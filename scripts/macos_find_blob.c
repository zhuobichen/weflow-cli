/* 直接找"被异或掩码保护"的库密钥 blob。
 *
 * 背景：4.1.8+ 之后，密钥不再以明文常驻内存；常驻的那份是 x'<64hex key><32hex salt>'
 * 与一个 32 字节掩码逐字节异或后的结果（掩码周期 32）。所以正则和裸 32 字节都搜不到。
 *
 * 关键技巧（不需要知道掩码，也不用去二进制里找常量）：
 *   blob 明文 = "x'" + 64 hex(key) + 32 hex(salt) + "'"
 *   其中 32 hex 的 salt **就是库文件第一页的前 16 字节** —— 我们本地能读到。
 *   于是 mask 的 32 个字节全部可以从"blob 的 66..97 位 XOR salt_hex"反推出来。
 *   再用下面三条一字节等式做超便宜的预筛（命中率 ~2^-24），通过者做整段校验。
 *
 * usage: findblob <pid> <db_page1> [pid...]
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <mach/vm_region.h>

static int hexval(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static char g_salt[32];          /* 库 salt 的 32 个 hex 字符（小写） */
static int g_hits = 0;

static void try_window(const unsigned char *W, mach_vm_address_t at) {
    unsigned char m0 = (unsigned char)(W[0] ^ 'x');
    unsigned char m1 = (unsigned char)(W[1] ^ '\'');
    unsigned char m2 = (unsigned char)(W[66] ^ g_salt[0]);

    /* 三条必要等式：用已知明文位置反推同一下标的掩码字节，必须一致 */
    if ((unsigned char)(W[98] ^ m2) != '\'') return;
    if ((unsigned char)(W[96] ^ g_salt[30]) != m0) return;
    if ((unsigned char)(W[97] ^ g_salt[31]) != m1) return;

    unsigned char mask[32];
    for (int k = 0; k < 32; k++) {
        int idx = (66 + k) % 32;
        mask[idx] = (unsigned char)(W[66 + k] ^ g_salt[k]);
    }
    /* 整段校验：必须解出 x'<96 hex>' */
    unsigned char plain[99];
    for (int j = 0; j < 99; j++) plain[j] = (unsigned char)(W[j] ^ mask[j % 32]);
    if (plain[0] != 'x' || plain[1] != '\'' || plain[98] != '\'') return;
    for (int j = 2; j < 98; j++) if (hexval((char)plain[j]) < 0) return;
    /* salt 段必须与我们给的 salt 一致 */
    for (int k = 0; k < 32; k++) {
        char c = (char)plain[66 + k];
        if ((c >= 'A' && c <= 'F')) c = (char)(c - 'A' + 'a');
        if (c != g_salt[k]) return;
    }

    printf("HIT@0x%llx key=", (unsigned long long)at);
    for (int j = 2; j < 66; j++) putchar(plain[j]);
    printf(" salt=");
    for (int j = 66; j < 98; j++) putchar(plain[j]);
    printf("\n");
    fflush(stdout);
    g_hits++;
}

int main(int argc, char **argv) {
    if (argc < 3) { fprintf(stderr, "usage: findblob <pid> <db_page1> [pid...]\n"); return 2; }
    FILE *f = fopen(argv[2], "rb");
    if (!f) { perror("db"); return 2; }
    unsigned char page[16];
    if (fread(page, 1, 16, f) != 16) { fprintf(stderr, "short db\n"); return 2; }
    fclose(f);
    static const char *hexd = "0123456789abcdef";
    for (int i = 0; i < 16; i++) { g_salt[i * 2] = hexd[page[i] >> 4]; g_salt[i * 2 + 1] = hexd[page[i] & 15]; }

    for (int ai = 1; ai < argc; ai++) {
        if (ai == 2) continue;
        pid_t pid = (pid_t)atoi(argv[ai]);
        task_t task = MACH_PORT_NULL;
        if (task_for_pid(mach_task_self(), pid, &task) != KERN_SUCCESS) { fprintf(stderr, "pid %d: tfp failed\n", (int)pid); continue; }
        mach_vm_address_t addr = 0; mach_vm_size_t size = 0; natural_t depth = 0;
        vm_region_submap_info_data_64_t info;
        mach_msg_type_number_t count = VM_REGION_SUBMAP_INFO_COUNT_64;
        unsigned long long bytes = 0;
        while (1) {
            kern_return_t kr = mach_vm_region_recurse(task, &addr, &size, &depth,
                                                     (vm_region_recurse_info_t)&info, &count);
            if (kr != KERN_SUCCESS) break;
            count = VM_REGION_SUBMAP_INFO_COUNT_64;
            if (info.is_submap) { depth++; continue; }
            if (size > 0) {
                const size_t chunk = 4u << 20;
                unsigned char *buf = malloc(chunk + 128);
                if (!buf) break;
                for (mach_vm_address_t off = 0; off < size; off += chunk) {
                    size_t want = (size - off > chunk + 128) ? chunk + 128 : (size_t)(size - off);
                    mach_vm_size_t got = 0;
                    kr = mach_vm_read_overwrite(task, addr + off, want, (mach_vm_address_t)buf, &got);
                    if (kr == KERN_SUCCESS && got > 99) {
                        bytes += got;
                        for (size_t i = 0; i + 99 <= got; i++) try_window(buf + i, addr + off + i);
                    }
                }
                free(buf);
            }
            addr += size;
        }
        fprintf(stderr, "pid %d: bytes=%llu\n", (int)pid, bytes);
        mach_port_deallocate(mach_task_self(), task);
    }
    fprintf(stderr, "hits=%d\n", g_hits);
    return g_hits > 0 ? 0 : 1;
}
