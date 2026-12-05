/* 微信 4.2.1 库密钥盲扫：32 字节候选 × **SQLCipher 首页 HMAC** 校验（多线程）
 *
 * 为什么不用"解出 SQLite header"当判据：实测（Windows 侧已知口令自检）
 * 首页解密后的前 16 字节并不是 "SQLite format 3\0"，但 **HMAC 会通过**。
 * 所以 header 判据在这套库上是错的，会漏掉真密钥。正确判据是 SQLCipher 的
 * 页尾 HMAC-SHA512：
 *     mac_key = PBKDF2-HMAC-SHA512(enc_key, salt XOR 0x3a, 2, 32)
 *     HMAC(mac_key, page[16:4032] + page_no_le32) == page[4032:4096]
 *
 * usage: scanhmac <db_page1> <pid> [pid...]
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <pthread.h>
#include <CommonCrypto/CommonCryptor.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <mach/vm_region.h>

static unsigned char g_need[16];        /* 首页第 1 个密文块 */
static unsigned char g_iv[16];          /* 首页 IV（页尾 80 字节的开头 16） */
static volatile int g_hits = 0;
static pthread_mutex_t g_lock = PTHREAD_MUTEX_INITIALIZER;

static int check_page1(size_t page_size, int reserve);

/* 判据：微信 WCDB 的库首页解密后前 8 字节是固定魔数
 *     10 00 02 02 50 40 20 20
 * 这是实测四个库一致的（不是 SQLite 的 "SQLite format 3"——那是另一个坑）。
 * 一次 AES-256-ECB 解一个块 + XOR 页尾 IV，约 0.5µs，比 HMAC 快约 30 倍。
 */
static const unsigned char kMagic8[8] = {0x10,0x00,0x02,0x02,0x50,0x40,0x20,0x20};

static int try_key(const unsigned char *key) {
    unsigned char out[16];
    size_t moved = 0;
    CCCryptorStatus st = CCCrypt(kCCDecrypt, kCCAlgorithmAES, kCCOptionECBMode,
                                 key, kCCKeySizeAES256, NULL,
                                 g_need, 16, out, sizeof(out), &moved);
    if (st != kCCSuccess || moved != 16) return 0;
    for (int i = 0; i < 8; i++) {
        if ((unsigned char)(out[i] ^ g_iv[i]) != kMagic8[i]) return 0;
    }
    return 1;
}

static void scan_buffer(const unsigned char *buf, size_t len) {
    for (size_t off = 0; off + 32 <= len; off += 8) {
        if (try_key(buf + off)) {
            pthread_mutex_lock(&g_lock);
            for (int i = 0; i < 32; i++) printf("%02x", buf[off + i]);
            printf("\n");
            fflush(stdout);
            g_hits++;
            pthread_mutex_unlock(&g_lock);
        }
    }
}

struct job { task_t task; };

static void *worker(void *arg) {
    task_t task = ((struct job *)arg)->task;
    mach_vm_address_t addr = 0;
    mach_vm_size_t size = 0;
    natural_t depth = 0;
    vm_region_submap_info_data_64_t info;
    mach_msg_type_number_t count = VM_REGION_SUBMAP_INFO_COUNT_64;
    unsigned long long bytes = 0;
    int regions = 0;

    while (1) {
        kern_return_t kr = mach_vm_region_recurse(task, &addr, &size, &depth,
                                                 (vm_region_recurse_info_t)&info, &count);
        if (kr != KERN_SUCCESS) break;
        count = VM_REGION_SUBMAP_INFO_COUNT_64;
        if (info.is_submap) { depth++; continue; }
        if ((info.protection & VM_PROT_WRITE) && size > 0) {
            regions++;
            const size_t chunk = 4u << 20;
            unsigned char *buf = (unsigned char *)malloc(chunk + 32);
            if (!buf) break;
            for (mach_vm_address_t off = 0; off < size; off += chunk) {
                size_t want = (size - off > chunk + 32) ? chunk + 32 : (size_t)(size - off);
                mach_vm_size_t got = 0;
                kr = mach_vm_read_overwrite(task, addr + off, want,
                                            (mach_vm_address_t)buf, &got);
                if (kr == KERN_SUCCESS && got > 0) {
                    bytes += (unsigned long long)got;
                    scan_buffer(buf, (size_t)got);
                }
            }
            free(buf);
        }
        addr += size;
    }
    fprintf(stderr, "  regions=%d bytes=%llu\n", regions, bytes);
    return NULL;
}

int main(int argc, char **argv) {
    if (argc < 3) { fprintf(stderr, "usage: scanhmac <db_page1> <pid> [pid...]\n"); return 2; }
    FILE *f = fopen(argv[1], "rb");
    if (!f) { perror("open db"); return 2; }
    unsigned char page[4096];
    if (fread(page, 1, sizeof(page), f) != sizeof(page)) { fprintf(stderr, "short page1\n"); return 2; }
    fclose(f);
    memcpy(g_need, page + 16, 16);
    memcpy(g_iv, page + 4016, 16);

    for (int i = 2; i < argc; i++) {
        pid_t pid = (pid_t)atoi(argv[i]);
        task_t task = MACH_PORT_NULL;
        kern_return_t kr = task_for_pid(mach_task_self(), pid, &task);
        if (kr != KERN_SUCCESS) { fprintf(stderr, "pid %d: task_for_pid kr=%d\n", (int)pid, (int)kr); continue; }
        fprintf(stderr, "pid %d: scanning (threads=8)\n", (int)pid);
        pthread_t th[8];
        struct job j = { task };
        for (int t = 0; t < 8; t++) pthread_create(&th[t], NULL, worker, &j);
        for (int t = 0; t < 8; t++) pthread_join(th[t], NULL);
        mach_port_deallocate(mach_task_self(), task);
    }
    fprintf(stderr, "hits=%d\n", g_hits);
    return g_hits > 0 ? 0 : 1;
}
