# -*- coding: utf-8 -*-
"""issue #22：引用回复（`apptype=57`）的**回复正文**曾被两层上限切掉后半段。

`<title>` 在 57 里不是标题，是这条消息自己说的话。原来它连着撞两道墙：

1. `non_text_display()` 把它当标题按 60 字截断 —— 本机 402 条真实引用回复里 8 条正文超过
   60 字（最长 208），输出被压成固定 192 字；
2. `_message_dict()` 的 `parsedContent` 对非文本再套 200 字上限 —— 就算第 1 道放开，
   208 字那条仍然只留 200 字。

两条都量过（同一批数据）：修前 `replyBodyKept=0/8`、修后 `8/8`；而**链接标题的正对照
8 条仍然照旧被截在 60 字**——放宽的只有"回复正文"，不是把标题也放开。

关于"正文"与"标签"的分界：`apptype != 57` 的非文本（图片/文件/表情…）显示形态是标签，
200 字上限对它们仍然有效，本文件最后一条钉住这一点（不然"修 #22"会顺手把标签也放大）。
"""
import sys
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))

import nt_decrypt as nd  # noqa: E402

APPMSG = 49
QUOTE = 57


def quote_type(apptype=QUOTE):
    return apptype * 2 ** 32 + APPMSG


def build(xml, local_type=QUOTE):
    # 真实库里 AppMsg 的 `message_content` 是 **BLOB**（bytes），不是 str。
    # 传 str 会走进 `_message_dict` 的另一条分支（把原始 XML 当正文给下游），
    # 那是另一件事——这里要测的是"AppMsg → 显示形态"这条路。
    return nd._message_dict(
        {'local_type': quote_type(local_type), 'message_content': xml.encode('utf-8')},
        {}, {}, '')['parsedContent']


def quote_xml(body, quoted=None):
    refer = '' if quoted is None else \
        '<refermsg><type>1</type><content>%s</content></refermsg>' % quoted
    return '<msg><appmsg><title>%s</title>%s</appmsg></msg>' % (body, refer)


class QuoteReplyIsBodyNotTitleTests(unittest.TestCase):
    def test_a_long_reply_keeps_every_character(self):
        body = '这是一段比较长的引用回复，' * 12 + '\n第二段也要在。'
        out = build(quote_xml(body, '被引原文'))
        self.assertIn(body, out, '回复正文被截断了：%r' % out[:80])
        self.assertIn('被引原文', out, '被引原文不该因为这次放宽而消失')
        self.assertNotIn('…', out.split(nd.QUOTE_SEP)[0], '回复正文不该带省略号')

    def test_a_reply_over_the_old_200_char_cap_survives_parsed_content(self):
        # 第二条墙：`parsedContent` 的 200 字上限。208 字是本机真实存在的最长一条。
        body = '字' * 208
        out = build(quote_xml(body))
        self.assertEqual(len(out), len('[引用] ') + 208, 'parsedContent 又按 200 截了')
        self.assertIn(body, out)

    def test_the_runaway_guard_still_exists(self):
        # 放宽不等于没有上限：解析走偏时不许把一大段 XML 当正文交给下游。
        out = build(quote_xml('字' * 5000))
        self.assertLessEqual(len(out), len('[引用] ') + nd.REPLY_CLIP + 1)
        self.assertTrue(out.endswith('…'), '截了就要留省略号，别让人以为话说完了')

    def test_a_long_link_title_is_still_clipped_at_60(self):
        # 正对照：标题类文本的 60 字上限没被动到。
        out = build(quote_xml('标' * 200), local_type=6)
        self.assertEqual(out, '[文件] ' + '标' * 60 + '…')

    def test_label_only_non_text_is_still_capped_at_200(self):
        # 不是正文的非文本仍然守 200 字展示上限（这里用系统消息，它的显示形态没有别的截断，
        # 所以能直接看到 200 这道墙还在）。文件/图片那类先被 60 字标题上限挡住，量不到 200。
        payload = '<sysmsg><content>%s</content></sysmsg>' % ('字' * 400)
        out = nd._message_dict(
            {'local_type': 10000, 'message_content': payload.encode('utf-8')}, {}, {}, '')['parsedContent']
        self.assertEqual(len(out), 200, '标签类非文本的 200 字上限被顺手放开了')


if __name__ == '__main__':
    unittest.main()
