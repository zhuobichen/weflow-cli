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
#include <CommonCrypto/CommonHMAC.h>
#include <CommonCrypto/CommonKeyDerivation.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <mach/vm_region.h>

static unsigned char g_salt[16];
static unsigned char g_body[4016];      /* page[16:4032] */
static unsigned char g_mac[64];         /* page[4032:4096] */
static unsigned char g_macsalt[16];
static volatile int g_hits = 0;
static pthread_mutex_t g_lock = PTHREAD_MUTEX_INITIALIZER;

static int check_page1(size_t page_size, int reserve);

static int try_key(const unsigned char *key) {
    unsigned char mac_key[32];
    if (CCKeyDerivationPBKDF(kCCPBKDF2, (const char *)key, 32,
                             g_macsalt, 16, kCCPRFHmacAlgSHA512, 2,
                             mac_key, sizeof(mac_key)) != kCCSuccess) return 0;
    unsigned char out[CC_SHA512_DIGEST_LENGTH];
    CCHmacContext ctx;
    CCHmacInit(&ctx, kCCHmacAlgSHA512, mac_key, sizeof(mac_key));
    CCHmacUpdate(&ctx, g_body, sizeof(g_body));
    unsigned char page4[4] = {1, 0, 0, 0};
    CCHmacUpdate(&ctx, page4, 4);
    CCHmacFinal(&ctx, out);
    if (memcmp(out, g_mac, 64) != 0) return 0;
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
    memcpy(g_salt, page, 16);
    for (int i = 0; i < 16; i++) g_macsalt[i] = (unsigned char)(page[i] ^ 0x3a);
    memcpy(g_body, page + 16, sizeof(g_body));
    memcpy(g_mac, page + 4032, 64);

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
