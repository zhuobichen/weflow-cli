/* 扫描微信进程内存，找 WCDB 缓存的库密钥串：x'<64 hex key><32 hex salt>'
 *
 * 判据来自社区多平台实现：微信 4.x 把每个库的原始密钥以明文 ASCII 缓存在进程内存里，
 * 形态固定为 96 个 hex 包在 x'...' 里。它自带 salt，可以直接与库首页的 16 字节盐对上，
 * 再用 HMAC-SHA512 验一遍，所以误报可控。
 *
 * 需要 task_for_pid 权限：SIP 关闭，或把微信 ad-hoc 重签去掉 Hardened Runtime。
 * 输出（stdout）：每行 "key_hex salt_hex"；stderr 输出诊断统计。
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
    if (len < 100) return;
    for (size_t i = 0; i + 100 <= len; i++) {
        if (buf[i] != 'x' || buf[i + 1] != '\'') continue;
        size_t j = i + 2;
        int ok = 1;
        for (int k = 0; k < 96; k++) {
            if (!is_hex((char)buf[j + k])) { ok = 0; break; }
        }
        if (!ok) continue;
        if (buf[j + 96] != '\'') continue;
        if (i > 0) {
            char prev = (char)buf[i - 1];
            if (is_hex(prev) || prev == '\'') continue;
        }
        printf("%.64s %.32s\n", (const char *)(buf + j), (const char *)(buf + j + 64));
        fflush(stdout);
        (*hits)++;
        i += 99;
    }
}

static void scan_task(task_t task, int *hits) {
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

        if ((info.protection & VM_PROT_READ) && size > 0) {
            regions++;
            const size_t chunk = 4u << 20;
            unsigned char *buf = (unsigned char *)malloc(chunk + 128);
            if (!buf) break;
            for (mach_vm_address_t off = 0; off < size; off += chunk) {
                size_t want = (size - off > chunk + 128) ? chunk + 128 : (size_t)(size - off);
                mach_vm_size_t got = 0;
                kr = mach_vm_read_overwrite(task, addr + off, want,
                                            (mach_vm_address_t)buf, &got);
                if (kr == KERN_SUCCESS && got > 0) {
                    bytes += (unsigned long long)got;
                    scan_buffer(buf, (size_t)got, hits);
                }
            }
            free(buf);
        }
        addr += size;
    }
    fprintf(stderr, "  regions=%d bytes=%llu\n", regions, bytes);
}

int main(int argc, char **argv) {
    int hits = 0;
    if (argc < 2) {
        fprintf(stderr, "usage: scan <pid> [pid...]\n");
        return 2;
    }
    for (int i = 1; i < argc; i++) {
        pid_t pid = (pid_t)atoi(argv[i]);
        task_t task = MACH_PORT_NULL;
        kern_return_t kr = task_for_pid(mach_task_self(), pid, &task);
        if (kr != KERN_SUCCESS) {
            fprintf(stderr, "pid %d: task_for_pid failed kr=%d\n", (int)pid, (int)kr);
            continue;
        }
        fprintf(stderr, "pid %d: scanning\n", (int)pid);
        scan_task(task, &hits);
        mach_port_deallocate(mach_task_self(), task);
    }
    fprintf(stderr, "hits=%d\n", hits);
    return hits > 0 ? 0 : 1;
}
