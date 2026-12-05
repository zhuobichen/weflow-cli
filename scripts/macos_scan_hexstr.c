/* 在微信进程内存里找 **64 个 hex 字符** 的 ASCII 串（口令的常见存储形态），
 * 交给调用方做 PBKDF2 派生 + 首页魔数校验。
 *
 * 为什么先找 hex 串而不是直接找 32 字节密钥：本轮实测已经把"裸 32 字节密钥"
 * 在 14 个进程的可写区（各 1.5GB）和主进程全部 region（7GB）里都排除了。
 * 剩下的可能形态是"口令本身"，而口令在配置里就是 64 位 hex。
 *
 * usage: scanhex <pid> [pid...]
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <mach/vm_region.h>

static int is_hex(char c) {
    return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

static void scan_buffer(const unsigned char *buf, size_t len, int *hits) {
    for (size_t i = 0; i + 64 <= len; i++) {
        int ok = 1;
        for (int k = 0; k < 64; k++) if (!is_hex((char)buf[i + k])) { ok = 0; break; }
        if (!ok) continue;
        /* 边界：前后不能再接 hex，避免从更长的串里截 64 位 */
        if (i > 0 && is_hex((char)buf[i - 1])) continue;
        if (i + 64 < len && is_hex((char)buf[i + 64])) continue;
        printf("%.64s\n", (const char *)(buf + i));
        fflush(stdout);
        (*hits)++;
        i += 63;
    }
}

int main(int argc, char **argv) {
    if (argc < 2) { fprintf(stderr, "usage: scanhex <pid> [pid...]\n"); return 2; }
    int hits = 0;
    for (int i = 1; i < argc; i++) {
        pid_t pid = (pid_t)atoi(argv[i]);
        task_t task = MACH_PORT_NULL;
        kern_return_t kr = task_for_pid(mach_task_self(), pid, &task);
        if (kr != KERN_SUCCESS) { fprintf(stderr, "pid %d: kr=%d\n", (int)pid, (int)kr); continue; }
        mach_vm_address_t addr = 0; mach_vm_size_t size = 0; natural_t depth = 0;
        vm_region_submap_info_data_64_t info;
        mach_msg_type_number_t count = VM_REGION_SUBMAP_INFO_COUNT_64;
        unsigned long long bytes = 0;
        while (1) {
            kr = mach_vm_region_recurse(task, &addr, &size, &depth,
                                        (vm_region_recurse_info_t)&info, &count);
            if (kr != KERN_SUCCESS) break;
            count = VM_REGION_SUBMAP_INFO_COUNT_64;
            if (info.is_submap) { depth++; continue; }
            if (size > 0) {
                const size_t chunk = 4u << 20;
                unsigned char *buf = (unsigned char *)malloc(chunk + 64);
                if (!buf) break;
                for (mach_vm_address_t off = 0; off < size; off += chunk) {
                    size_t want = (size - off > chunk + 64) ? chunk + 64 : (size_t)(size - off);
                    mach_vm_size_t got = 0;
                    kr = mach_vm_read_overwrite(task, addr + off, want,
                                                (mach_vm_address_t)buf, &got);
                    if (kr == KERN_SUCCESS && got > 0) { bytes += got; scan_buffer(buf, (size_t)got, &hits); }
                }
                free(buf);
            }
            addr += size;
        }
        fprintf(stderr, "pid %d: bytes=%llu hits=%d\n", (int)pid, bytes, hits);
        mach_port_deallocate(mach_task_self(), task);
    }
    fprintf(stderr, "total=%d\n", hits);
    return 0;
}
