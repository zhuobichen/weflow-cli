/* 读进程任意地址的一段内存（十六进制 + ASCII），用于顺着配置对象翻字段。
 * usage: readmem <pid> <hexaddr> <len>
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>

int main(int argc, char **argv) {
    if (argc < 4) { fprintf(stderr, "usage: readmem <pid> <hexaddr> <len>\n"); return 2; }
    pid_t pid = (pid_t)atoi(argv[1]);
    unsigned long long addr = strtoull(argv[2], NULL, 16);
    size_t len = (size_t)strtoul(argv[3], NULL, 10);
    if (len == 0 || len > (8u << 20)) { fprintf(stderr, "bad len\n"); return 2; }

    task_t task = MACH_PORT_NULL;
    if (task_for_pid(mach_task_self(), pid, &task) != KERN_SUCCESS) { fprintf(stderr, "task_for_pid failed\n"); return 2; }
    unsigned char *buf = malloc(len);
    if (!buf) return 2;
    mach_vm_size_t got = 0;
    kern_return_t kr = mach_vm_read_overwrite(task, addr, len, (mach_vm_address_t)buf, &got);
    if (kr != KERN_SUCCESS) { fprintf(stderr, "read failed kr=%d\n", (int)kr); return 2; }
    for (size_t off = 0; off + 16 <= got; off += 16) {
        printf("%016llx ", addr + off);
        for (int i = 0; i < 16; i++) printf("%02x", buf[off + i]);
        printf("  ");
        for (int i = 0; i < 16; i++) { unsigned char ch = buf[off + i]; putchar(ch >= 32 && ch < 127 ? ch : '.'); }
        putchar('\n');
    }
    free(buf);
    mach_port_deallocate(mach_task_self(), task);
    return 0;
}
