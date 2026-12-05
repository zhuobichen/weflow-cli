/* 把"包含指定地址的那个 region"整块 dump 到文件（heap 通常几十~几百 MB）。
 * 比按固定区间 dump 可靠：不会因为首地址未映射而全失败。
 * usage: dumpregion <pid> <hexaddr> <outfile>
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <mach/vm_region.h>

int main(int argc, char **argv) {
    if (argc < 4) { fprintf(stderr, "usage: dumpregion <pid> <hexaddr> <outfile>\n"); return 2; }
    pid_t pid = (pid_t)atoi(argv[1]);
    unsigned long long want = strtoull(argv[2], NULL, 16);
    task_t task = MACH_PORT_NULL;
    if (task_for_pid(mach_task_self(), pid, &task) != KERN_SUCCESS) { fprintf(stderr, "task_for_pid failed\n"); return 2; }

    mach_vm_address_t addr = 0; mach_vm_size_t size = 0; natural_t depth = 0;
    vm_region_submap_info_data_64_t info;
    mach_msg_type_number_t count = VM_REGION_SUBMAP_INFO_COUNT_64;
    int found = 0;
    while (1) {
        kern_return_t kr = mach_vm_region_recurse(task, &addr, &size, &depth,
                                                 (vm_region_recurse_info_t)&info, &count);
        if (kr != KERN_SUCCESS) break;
        count = VM_REGION_SUBMAP_INFO_COUNT_64;
        if (info.is_submap) { depth++; continue; }
        if (want >= addr && want < addr + size) { found = 1; break; }
        addr += size;
    }
    if (!found) { fprintf(stderr, "region not found for 0x%llx\n", want); return 2; }
    fprintf(stderr, "region=0x%llx size=%llu\n", (unsigned long long)addr, (unsigned long long)size);

    FILE *out = fopen(argv[3], "wb");
    if (!out) { perror("out"); return 2; }
    const size_t chunk = 4u << 20;
    unsigned char *buf = malloc(chunk);
    size_t ok = 0;
    for (mach_vm_address_t off = 0; off < size; off += chunk) {
        size_t w = (size - off > chunk) ? chunk : (size_t)(size - off);
        mach_vm_size_t got = 0;
        if (mach_vm_read_overwrite(task, addr + off, w, (mach_vm_address_t)buf, &got) == KERN_SUCCESS && got > 0) {
            fwrite(buf, 1, (size_t)got, out);
            ok += (size_t)got;
        } else {
            memset(buf, 0, w);
            fwrite(buf, 1, w, out);
        }
    }
    fclose(out);
    free(buf);
    fprintf(stderr, "wrote=%zu\n", ok);
    mach_port_deallocate(mach_task_self(), task);
    return 0;
}
