/* 在"以某个地址为中心的一段内存"里，一次匹配多个库的 salt，找出各自的异或密钥 blob。
 *
 * 为什么限定范围：全量扫描 7GB × 21 个 salt 太慢；而所有库的 blob 通常挤在同一片堆里，
 * 先用单 salt 版找到一个 blob 的地址，再以它为中心扫 ±N MB，就足够覆盖其余库。
 *
 * salts 文件：每行 "<salt_hex(32)> <path>"
 * usage: findblobm <pid> <salts.txt> <hexcenter> <rangebytes>
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <mach/vm_region.h>

struct ent { char salt[33]; char path[400]; };
static struct ent ents[256];
static int nent = 0;
static int hits = 0;

static int hexval(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static void try_one(const unsigned char *W, unsigned long long at, const char *salt, const char *path) {
    unsigned char m0 = (unsigned char)(W[0] ^ 'x');
    unsigned char m1 = (unsigned char)(W[1] ^ '\'');
    unsigned char m2 = (unsigned char)(W[66] ^ salt[0]);
    if ((unsigned char)(W[98] ^ m2) != '\'') return;
    if ((unsigned char)(W[96] ^ salt[30]) != m0) return;
    if ((unsigned char)(W[97] ^ salt[31]) != m1) return;

    unsigned char mask[32];
    for (int k = 0; k < 32; k++) mask[(66 + k) % 32] = (unsigned char)(W[66 + k] ^ salt[k]);

    unsigned char plain[99];
    for (int j = 0; j < 99; j++) plain[j] = (unsigned char)(W[j] ^ mask[j % 32]);
    if (plain[0] != 'x' || plain[1] != '\'' || plain[98] != '\'') return;
    for (int j = 2; j < 98; j++) if (hexval((char)plain[j]) < 0) return;
    for (int k = 0; k < 32; k++) {
        char c = (char)plain[66 + k];
        if (c >= 'A' && c <= 'F') c = (char)(c - 'A' + 'a');
        if (c != salt[k]) return;
    }
    printf("HIT\t%s\t%.64s\t0x%llx\n", path, (const char *)(plain + 2), at);
    fflush(stdout);
    hits++;
}

int main(int argc, char **argv) {
    if (argc < 5) { fprintf(stderr, "usage: findblobm <pid> <salts.txt> <hexcenter> <range>\n"); return 2; }
    pid_t pid = (pid_t)atoi(argv[1]);
    FILE *sf = fopen(argv[2], "r");
    if (!sf) { perror("salts"); return 2; }
    char line[600];
    while (fgets(line, sizeof(line), sf) && nent < 256) {
        char *sp = strchr(line, ' ');
        if (!sp) continue;
        *sp = 0;
        if (strlen(line) != 32) continue;
        strncpy(ents[nent].salt, line, 32);
        ents[nent].salt[32] = 0;
        char *p = sp + 1;
        size_t l = strlen(p);
        while (l && (p[l-1] == '\n' || p[l-1] == '\r')) p[--l] = 0;
        strncpy(ents[nent].path, p, sizeof(ents[nent].path) - 1);
        nent++;
    }
    fclose(sf);
    fprintf(stderr, "salts=%d\n", nent);

    unsigned long long center = strtoull(argv[3], NULL, 16);
    unsigned long long range = strtoull(argv[4], NULL, 10);
    unsigned long long lo = center > range ? center - range : 0;
    unsigned long long hi = center + range;

    task_t task = MACH_PORT_NULL;
    if (task_for_pid(mach_task_self(), pid, &task) != KERN_SUCCESS) { fprintf(stderr, "tfp failed\n"); return 2; }

    mach_vm_address_t addr = 0; mach_vm_size_t size = 0; natural_t depth = 0;
    vm_region_submap_info_data_64_t info;
    mach_msg_type_number_t count = VM_REGION_SUBMAP_INFO_COUNT_64;
    unsigned long long scanned = 0;
    while (1) {
        kern_return_t kr = mach_vm_region_recurse(task, &addr, &size, &depth,
                                                 (vm_region_recurse_info_t)&info, &count);
        if (kr != KERN_SUCCESS) break;
        count = VM_REGION_SUBMAP_INFO_COUNT_64;
        if (info.is_submap) { depth++; continue; }
        if (size > 0 && addr < hi && addr + size > lo) {
            const size_t chunk = 4u << 20;
            unsigned char *buf = malloc(chunk + 128);
            if (!buf) break;
            for (mach_vm_address_t off = 0; off < size; off += chunk) {
                mach_vm_address_t a = addr + off;
                if (a + chunk < lo || a > hi) continue;
                size_t want = (size - off > chunk + 128) ? chunk + 128 : (size_t)(size - off);
                mach_vm_size_t got = 0;
                kr = mach_vm_read_overwrite(task, a, want, (mach_vm_address_t)buf, &got);
                if (kr == KERN_SUCCESS && got > 99) {
                    scanned += got;
                    for (size_t i = 0; i + 99 <= got; i++) {
                        for (int e = 0; e < nent; e++) try_one(buf + i, a + i, ents[e].salt, ents[e].path);
                    }
                }
            }
            free(buf);
        }
        addr += size;
    }
    fprintf(stderr, "scanned=%llu hits=%d\n", scanned, hits);
    mach_port_deallocate(mach_task_self(), task);
    return hits > 0 ? 0 : 1;
}
