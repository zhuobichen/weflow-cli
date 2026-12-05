/* 在进程内存里搜"指向给定地址的指针"（8 字节小端），用于顺着
 *   C 字符串 (com.Tencent.WCDB.Config.Cipher) ← std::string 节点 {ptr,len} ← config 对象
 * 这条引用链找 WCDB 的配置对象。
 *
 * usage: findptr <pid> <hexaddr> [hexaddr...]
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <mach/vm_region.h>

#define WIN 512

static void dump(task_t task, mach_vm_address_t at) {
    mach_vm_address_t start = at > WIN ? at - WIN : 0;
    size_t len = WIN * 2;
    unsigned char *buf = malloc(len);
    if (!buf) return;
    mach_vm_size_t got = 0;
    if (mach_vm_read_overwrite(task, start, len, (mach_vm_address_t)buf, &got) != KERN_SUCCESS) { free(buf); return; }
    fprintf(stderr, "  ptr@0x%llx\n", (unsigned long long)at);
    for (size_t off = 0; off + 16 <= got; off += 16) {
        printf("%016llx ", (unsigned long long)(start + off));
        for (int i = 0; i < 16; i++) printf("%02x", buf[off + i]);
        printf("  ");
        for (int i = 0; i < 16; i++) { unsigned char ch = buf[off + i]; putchar(ch >= 32 && ch < 127 ? ch : '.'); }
        putchar('\n');
    }
    printf("--END--\n");
    free(buf);
}

int main(int argc, char **argv) {
    if (argc < 3) { fprintf(stderr, "usage: findptr <pid> <hexaddr> [...]\n"); return 2; }
    pid_t pid = (pid_t)atoi(argv[1]);
    task_t task = MACH_PORT_NULL;
    if (task_for_pid(mach_task_self(), pid, &task) != KERN_SUCCESS) { fprintf(stderr, "task_for_pid failed\n"); return 2; }

    unsigned long long targets[16];
    int nt = 0;
    for (int i = 2; i < argc && nt < 16; i++) targets[nt++] = strtoull(argv[i], NULL, 16);

    mach_vm_address_t addr = 0; mach_vm_size_t size = 0; natural_t depth = 0;
    vm_region_submap_info_data_64_t info;
    mach_msg_type_number_t count = VM_REGION_SUBMAP_INFO_COUNT_64;
    int hits = 0;
    unsigned long long bytes = 0;
    while (1) {
        kern_return_t kr = mach_vm_region_recurse(task, &addr, &size, &depth,
                                                 (vm_region_recurse_info_t)&info, &count);
        if (kr != KERN_SUCCESS) break;
        count = VM_REGION_SUBMAP_INFO_COUNT_64;
        if (info.is_submap) { depth++; continue; }
        if (size > 0) {
            const size_t chunk = 4u << 20;
            unsigned char *buf = malloc(chunk + 8);
            if (!buf) break;
            for (mach_vm_address_t off = 0; off < size; off += chunk) {
                size_t want = (size - off > chunk + 8) ? chunk + 8 : (size_t)(size - off);
                mach_vm_size_t got = 0;
                kr = mach_vm_read_overwrite(task, addr + off, want, (mach_vm_address_t)buf, &got);
                if (kr == KERN_SUCCESS && got >= 8) {
                    bytes += got;
                    for (size_t i = 0; i + 8 <= got; i += 8) {
                        unsigned long long v = *(unsigned long long *)(buf + i);
                        for (int t = 0; t < nt; t++) {
                            if (v == targets[t]) {
                                hits++;
                                fprintf(stderr, "hit target=%llx at 0x%llx\n", targets[t],
                                        (unsigned long long)(addr + off + i));
                                dump(task, addr + off + i);
                            }
                        }
                    }
                }
            }
            free(buf);
        }
        addr += size;
    }
    fprintf(stderr, "bytes=%llu hits=%d\n", bytes, hits);
    mach_port_deallocate(mach_task_self(), task);
    return 0;
}
