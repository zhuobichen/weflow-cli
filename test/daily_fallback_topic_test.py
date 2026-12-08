"""分层兜底：判断拿不到时按「人工类别 → 来源先验 → 关键词 → 真不知道」归主题（EXP-050）。

钉住 2026-12-08 的事故：Jev 全失败后，所有篇目被 `DEFAULT_TOPIC='学术'` 一锅端，
学术目录里塞满"烟花厂爆炸""高速起火"——数据没丢，但读者看到的是**错的分类**。
"""
import sys
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))

import biz_daily  # noqa: E402


def art(title='', source='某个号', account_name='', **extra):
    row = {'title': title, 'source': source, 'account_name': account_name, 'topic': ''}
    row.update(extra)
    return row


class KeywordTopicTests(unittest.TestCase):
    def test_no_keyword_returns_empty_not_news(self):
        """判不出来必须返回空串——返回"新闻"会把"整批没判断"伪装成正常分类。"""
        self.assertEqual(biz_daily._keyword_topic(art('今天天气不错')), '')

    def test_politics_is_recognised(self):
        """2026-12-08 之前关键词表里根本没有「政治」，那天 92 篇政治稿无处可去。"""
        for title in ('总书记送了他一件棉大衣', '国务院常务会议部署', '中央纪委通报'):
            self.assertEqual(biz_daily._keyword_topic(art(title)), '政治', title)

    def test_ai_and_academic_and_investment(self):
        self.assertEqual(biz_daily._keyword_topic(art('DeepSeek 发布新模型')), 'AI')
        self.assertEqual(biz_daily._keyword_topic(art('这篇 Nature 论文说了什么')), '学术')
        self.assertEqual(biz_daily._keyword_topic(art('A股涨停潮')), '投资')

    def test_guess_topic_keeps_old_default(self):
        """老的 `_guess_topic` 仍按"猜不出来当新闻"，它服务于 LLM 解析分支。"""
        self.assertEqual(biz_daily._guess_topic(art('今天天气不错')), '新闻')


class FallbackOrderTests(unittest.TestCase):
    PRIORS = {
        '稳定号': {'AI': 40, '新闻': 2},        # 95% → 可用
        '分散号': {'AI': 5, '新闻': 5},         # 50% → 门槛 0.5 时可用，改用 40/60 造不可用
        '偏科号': {'AI': 4, '新闻': 3, '文学': 3},  # top 占 40% → 不足门槛，不可用
        '冷门号': {'AI': 2},                    # 样本太少 → 不可用
    }

    def test_source_category_wins_over_everything(self):
        a = art('DeepSeek 发布新模型', source='稳定号', source_category='投资')
        self.assertEqual(biz_daily._fallback_topic(a, self.PRIORS), ('投资', 'category'))

    def test_stable_prior_wins_over_keyword(self):
        a = art('今天天气不错', source='稳定号')
        self.assertEqual(biz_daily._fallback_topic(a, self.PRIORS), ('AI', 'prior'))

    def test_prior_beats_keyword_even_when_keyword_disagrees(self):
        """先验来自历史，比通用关键词更贴自己的订阅构成。"""
        a = art('A股涨停潮', source='稳定号')          # 关键词会说投资
        self.assertEqual(biz_daily._fallback_topic(a, self.PRIORS), ('AI', 'prior'))

    def test_ambiguous_prior_falls_through_to_keyword(self):
        a = art('DeepSeek 发布新模型', source='偏科号')
        self.assertEqual(biz_daily._fallback_topic(a, self.PRIORS), ('AI', 'keyword'))

    def test_thin_prior_falls_through_to_keyword(self):
        a = art('政治局会议', source='冷门号')
        self.assertEqual(biz_daily._fallback_topic(a, self.PRIORS), ('政治', 'keyword'))

    def test_unknown_source_uses_keyword(self):
        a = art('Nature 新论文', source='从没见过的号')
        self.assertEqual(biz_daily._fallback_topic(a, {}), ('学术', 'keyword'))

    def test_nothing_known_falls_to_default_and_says_so(self):
        a = art('今天天气不错', source='从没见过的号')
        topic, how = biz_daily._fallback_topic(a, {})
        self.assertEqual(topic, biz_daily.FALLBACK_LAST_RESORT)
        self.assertEqual(topic, '新闻', '兜底类用"新闻"而不是"学术"（12-07 实测高 8.4 个点）')
        self.assertEqual(how, 'default')


class NormalizeTopicsTests(unittest.TestCase):
    def test_breakdown_and_fallback_count(self):
        priors = {'稳定号': {'AI': 40}}
        articles = [
            art('今天天气不错', source='稳定号'),          # prior
            art('DeepSeek 发布新模型', source='新的号'),   # keyword
            art('今天天气不错', source='新的号'),          # default
            {**art('已有主题', source='稳定号'), 'topic': '文学'},  # 已判过，不动
        ]
        count = biz_daily._normalize_topics(articles, priors=priors)
        self.assertEqual(count, 1, '只有"真不知道"才算兜底篇数')
        self.assertEqual(articles[0]['topic'], 'AI')
        self.assertEqual(articles[1]['topic'], 'AI')
        self.assertEqual(articles[2]['topic'], biz_daily.FALLBACK_LAST_RESORT)
        self.assertEqual(articles[3]['topic'], '文学', '已判定的主题不许被兜底覆盖')

    def test_grouping_still_partitions_everything(self):
        articles = [art('DeepSeek 发布新模型'), art('今天天气不错')]
        groups, _ = biz_daily._group_by_topic(articles, priors={})
        total = sum(len(v) for v in groups.values())
        self.assertEqual(total, 2, '每篇必须恰好落进一个主题桶')
        for t in groups:
            self.assertIn(t, biz_daily.TOPICS)


if __name__ == '__main__':
    unittest.main()
