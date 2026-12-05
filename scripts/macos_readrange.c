/* 把进程的一段内存原样 dump 到文件，供离线分析（比反复全量扫描快得多）。
 * usage: readrange <pid> <hexaddr> <len> <outfile>
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>

int main(int argc, char **argv) {
    if (argc < 5) { fprintf(stderr, "usage: readrange <pid> <hexaddr> <len> <outfile>\n"); return 2; }
    pid_t pid = (pid_t)atoi(argv[1]);
    unsigned long long addr = strtoull(argv[2], NULL, 16);
    size_t len = (size_t)strtoull(argv[3], NULL, 10);
    task_t task = MACH_PORT_NULL;
    if (task_for_pid(mach_task_self(), pid, &task) != KERN_SUCCESS) { fprintf(stderr, "task_for_pid failed\n"); return 2; }
    FILE *out = fopen(argv[4], "wb");
    if (!out) { perror("out"); return 2; }
    const size_t chunk = 1u << 20;
    unsigned char *buf = malloc(chunk);
    size_t done = 0, ok = 0;
    while (done < len) {
        size_t want = (len - done > chunk) ? chunk : (len - done);
        mach_vm_size_t got = 0;
        kern_return_t kr = mach_vm_read_overwrite(task, addr + done, want, (mach_vm_address_t)buf, &got);
        if (kr == KERN_SUCCESS && got > 0) {
            fwrite(buf, 1, (size_t)got, out);
            ok += (size_t)got;
        } else {
            /* 空洞用 0 填充，保持偏移与地址对应 */
            memset(buf, 0, want);
            fwrite(buf, 1, want, out);
        }
        done += want;
    }
    fclose(out);
    free(buf);
    fprintf(stderr, "start=0x%llx len=%zu read=%zu\n", addr, len, ok);
    mach_port_deallocate(mach_task_self(), task);
    return 0;
}
