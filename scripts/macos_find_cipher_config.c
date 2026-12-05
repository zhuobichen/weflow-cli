/* 在微信进程内存里找明文配置名 "com.Tencent.WCDB.Config.Cipher"，
 * 并把命中点前后一段内存 dump 出来（十六进制 + 地址），供离线分析对象布局。
 *
 * 为什么要找这个名字：4.1.8+ 之后密钥不再以明文常驻内存（实测 4.2.1 里
 * 裸 32 字节密钥和 64-hex 口令都扫不到），但 WCDB 要能按名字找回自己的配置对象，
 * 所以**配置名本身一定是明文**。以它为锚点可以顺着
 *     std::string 节点 → config 对象 → {data_ptr, data_len} blob
 * 把被异或掩码保护的那份密钥 blob 找出来。
 *
 * usage: findcfg <pid> [pid...]
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <mach/vm_region.h>

static const char kNeedle[] = "com.Tencent.WCDB.Config.Cipher";
#define NEEDLE_LEN (sizeof(kNeedle) - 1)
#define WIN_BEFORE 2048
#define WIN_AFTER  2048

static void dump_window(task_t task, mach_vm_address_t at, size_t before, size_t after) {
    mach_vm_address_t start = at > before ? at - before : 0;
    size_t len = before + after;
    unsigned char *buf = malloc(len);
    if (!buf) return;
    mach_vm_size_t got = 0;
    kern_return_t kr = mach_vm_read_overwrite(task, start, len, (mach_vm_address_t)buf, &got);
    if (kr != KERN_SUCCESS) { free(buf); return; }
    fprintf(stderr, "  hit@0x%llx window=0x%llx len=%llu\n",
            (unsigned long long)at, (unsigned long long)start, (unsigned long long)got);
    for (size_t off = 0; off + 16 <= got; off += 16) {
        printf("%016llx ", (unsigned long long)(start + off));
        for (int i = 0; i < 16; i++) printf("%02x", buf[off + i]);
        printf("  ");
        for (int i = 0; i < 16; i++) {
            unsigned char ch = buf[off + i];
            putchar(ch >= 32 && ch < 127 ? ch : '.');
        }
        putchar('\n');
    }
    printf("--END-WINDOW--\n");
    free(buf);
}

int main(int argc, char **argv) {
    if (argc < 2) { fprintf(stderr, "usage: findcfg <pid> [pid...]\n"); return 2; }
    int total = 0;
    for (int ai = 1; ai < argc; ai++) {
        pid_t pid = (pid_t)atoi(argv[ai]);
        task_t task = MACH_PORT_NULL;
        kern_return_t kr = task_for_pid(mach_task_self(), pid, &task);
        if (kr != KERN_SUCCESS) { fprintf(stderr, "pid %d: kr=%d\n", (int)pid, (int)kr); continue; }
        mach_vm_address_t addr = 0; mach_vm_size_t size = 0; natural_t depth = 0;
        vm_region_submap_info_data_64_t info;
        mach_msg_type_number_t count = VM_REGION_SUBMAP_INFO_COUNT_64;
        int hits = 0;
        unsigned long long bytes = 0;
        while (1) {
            kr = mach_vm_region_recurse(task, &addr, &size, &depth,
                                        (vm_region_recurse_info_t)&info, &count);
            if (kr != KERN_SUCCESS) break;
            count = VM_REGION_SUBMAP_INFO_COUNT_64;
            if (info.is_submap) { depth++; continue; }
            if (size > 0) {
                const size_t chunk = 4u << 20;
                unsigned char *buf = malloc(chunk + NEEDLE_LEN);
                if (!buf) break;
                for (mach_vm_address_t off = 0; off < size; off += chunk) {
                    size_t want = (size - off > chunk + NEEDLE_LEN) ? chunk + NEEDLE_LEN : (size_t)(size - off);
                    mach_vm_size_t got = 0;
                    kr = mach_vm_read_overwrite(task, addr + off, want,
                                                (mach_vm_address_t)buf, &got);
                    if (kr == KERN_SUCCESS && got >= NEEDLE_LEN) {
                        bytes += got;
                        for (size_t i = 0; i + NEEDLE_LEN <= got; i++) {
                            if (memcmp(buf + i, kNeedle, NEEDLE_LEN) == 0) {
                                hits++;
                                fprintf(stderr, "pid %d hit #%d at 0x%llx\n",
                                        (int)pid, hits, (unsigned long long)(addr + off + i));
                                dump_window(task, addr + off + i, WIN_BEFORE, WIN_AFTER);
                            }
                        }
                    }
                }
                free(buf);
            }
            addr += size;
        }
        fprintf(stderr, "pid %d: bytes=%llu hits=%d\n", (int)pid, bytes, hits);
        total += hits;
        mach_port_deallocate(mach_task_self(), task);
    }
    fprintf(stderr, "total hits=%d\n", total);
    return 0;
}
