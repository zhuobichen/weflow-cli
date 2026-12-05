/* 微信 4.2.1：二进制 32 字节候选 + AES 首页校验的密钥扫描器（多进程、可写区）
 *
 * 背景：4.2.1 上四条公开路径全失效（PBKDF2 不触发 / CCCrypt* 不触发 /
 * sqlite3_key 不触发 / 内存里没有 x'<96hex>' 明文串）。这里退到最朴素但确定的路：
 * 把可写内存里每个 8 字节对齐的 32 字节窗口当候选，用 AES-256-ECB 解库首页
 * 第一个密文块，XOR 掉 IV 后看是否为 "SQLite format 3\0"。
 *
 * usage: scanbin <db_page1> <pid> [pid...]
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <CommonCrypto/CommonCryptor.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <mach/vm_region.h>

static unsigned char g_need[16];
static unsigned char g_iv[16];
static const unsigned char kMagic[16] = {
    'S','Q','L','i','t','e',' ','f','o','r','m','a','t',' ','3','\0'
};

static int try_key(const unsigned char *key) {
    unsigned char out[16];
    size_t moved = 0;
    CCCryptorStatus st = CCCrypt(kCCDecrypt, kCCAlgorithmAES, kCCOptionECBMode,
                                 key, kCCKeySizeAES256, NULL,
                                 g_need, sizeof(g_need), out, sizeof(out), &moved);
    if (st != kCCSuccess || moved != 16) return 0;
    for (int i = 0; i < 16; i++) {
        if ((unsigned char)(out[i] ^ g_iv[i]) != kMagic[i]) return 0;
    }
    return 1;
}

static void scan_buffer(const unsigned char *buf, size_t len, int *hits) {
    for (size_t off = 0; off + 32 <= len; off += 8) {
        if (try_key(buf + off)) {
            for (int i = 0; i < 32; i++) printf("%02x", buf[off + i]);
            printf("\n");
            fflush(stdout);
            (*hits)++;
        }
    }
}

static int scan_task(task_t task) {
    mach_vm_address_t addr = 0;
    mach_vm_size_t size = 0;
    natural_t depth = 0;
    vm_region_submap_info_data_64_t info;
    mach_msg_type_number_t count = VM_REGION_SUBMAP_INFO_COUNT_64;
    int hits = 0;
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
                    scan_buffer(buf, (size_t)got, &hits);
                }
            }
            free(buf);
        }
        addr += size;
    }
    fprintf(stderr, "  regions=%d bytes=%llu hits=%d\n", regions, bytes, hits);
    return hits;
}

int main(int argc, char **argv) {
    if (argc < 3) {
        fprintf(stderr, "usage: scanbin <db_page1> <pid> [pid...]\n");
        return 2;
    }
    FILE *f = fopen(argv[1], "rb");
    if (!f) { perror("open db"); return 2; }
    unsigned char page[4096];
    if (fread(page, 1, sizeof(page), f) != sizeof(page)) {
        fprintf(stderr, "db page1 too short\n"); return 2;
    }
    fclose(f);
    memcpy(g_need, page + 16, 16);
    memcpy(g_iv, page + 4016, 16);

    int total = 0;
    for (int i = 2; i < argc; i++) {
        pid_t pid = (pid_t)atoi(argv[i]);
        task_t task = MACH_PORT_NULL;
        kern_return_t kr = task_for_pid(mach_task_self(), pid, &task);
        if (kr != KERN_SUCCESS) {
            fprintf(stderr, "pid %d: task_for_pid kr=%d\n", (int)pid, (int)kr);
            continue;
        }
        fprintf(stderr, "pid %d: scanning\n", (int)pid);
        total += scan_task(task);
        mach_port_deallocate(mach_task_self(), task);
    }
    fprintf(stderr, "total hits=%d\n", total);
    return total > 0 ? 0 : 1;
}
