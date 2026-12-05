/* 验证器：把内存里抓到的 64-hex 候选当作**口令**，
 *   1) key = PBKDF2-HMAC-SHA512(口令字节, salt=库首页前16字节, 256000)
 *   2) 用 key 做 AES-256-ECB 解首页第一个密文块，XOR 页尾 IV
 *   3) 看前 8 字节是否等于微信 WCDB 的魔数 10 00 02 02 50 40 20 20
 * 命中就打印该候选（口令）。
 *
 * usage: verify <db_page1> < candidates.txt
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <CommonCrypto/CommonCryptor.h>
#include <CommonCrypto/CommonKeyDerivation.h>

static const unsigned char kMagic8[8] = {0x10,0x00,0x02,0x02,0x50,0x40,0x20,0x20};

static int hexval(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

int main(int argc, char **argv) {
    if (argc < 2) { fprintf(stderr, "usage: verify <db_page1>\n"); return 2; }
    FILE *f = fopen(argv[1], "rb");
    if (!f) { perror("db"); return 2; }
    unsigned char page[4096];
    if (fread(page, 1, sizeof(page), f) != sizeof(page)) { fprintf(stderr, "short page\n"); return 2; }
    fclose(f);
    const unsigned char *salt = page;
    const unsigned char *ct = page + 16;
    const unsigned char *iv = page + 4016;

    char line[256];
    int total = 0, hits = 0;
    unsigned char pw[64], key[32], out[16];
    while (fgets(line, sizeof(line), stdin)) {
        size_t n = strlen(line);
        while (n && (line[n-1] == '\n' || line[n-1] == '\r')) line[--n] = 0;
        if (n != 64) continue;
        int ok = 1;
        for (int i = 0; i < 64; i++) {
            int v = hexval(line[i]);
            if (v < 0) { ok = 0; break; }
            pw[i] = (unsigned char)v;
        }
        if (!ok) continue;
        total++;

        /* 两种形态都试：hex 解码后的 32 字节（常见），以及 64 字符 ASCII 原文 */
        for (int form = 0; form < 2; form++) {
            const char *pass = (form == 0) ? (const char *)pw : line;
            size_t passlen = (form == 0) ? 32 : 64;
            if (CCKeyDerivationPBKDF(kCCPBKDF2, pass, passlen, salt, 16,
                                     kCCPRFHmacAlgSHA512, 256000,
                                     key, sizeof(key)) != kCCSuccess) continue;
            size_t moved = 0;
            if (CCCrypt(kCCDecrypt, kCCAlgorithmAES, kCCOptionECBMode,
                        key, kCCKeySizeAES256, NULL, ct, 16, out, sizeof(out), &moved) != kCCSuccess) continue;
            int match = 1;
            for (int i = 0; i < 8; i++) if ((unsigned char)(out[i] ^ iv[i]) != kMagic8[i]) { match = 0; break; }
            if (match) {
                printf("HIT form=%s %s\n", form == 0 ? "hex-bytes" : "ascii", line);
                fflush(stdout);
                hits++;
            }
        }
    }
    fprintf(stderr, "checked=%d hits=%d\n", total, hits);
    return hits > 0 ? 0 : 1;
}
