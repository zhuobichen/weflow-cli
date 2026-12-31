"""Run the daily reader with fictional articles, using only Python 3.11+."""
import argparse
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

DATE = '2026-10-18'
BRIEF = ('今天从一篇关于「记住」的文章开始。接着，去看研究者怎样记录一棵树的四季，'
         '再沿着河岸，读一封写给秋天的信。')
# Topic, publication, title, tags, relevance and article body. All content is fictional.
ARTICLES = [
    ('AI', '纸上实验室', '给 AI 一本笔记，还是一座图书馆？', ['知识库', '检索', '阅读笔记'], '高',
     '''周五收工前，我问助手：「上次讨论的那本书叫什么？」它列出了六本书。

我又加了三个字：在船上。答案只剩下一本。

## 一条线索，比一页摘要更有用

那天我们坐在渡轮的后排，隔着发动机的声音聊了一路。笔记里只写了书名和作者，而聊天记录里还留着一句「等下了船，我把目录发给你」。

后来，我给每一条摘录都多留了一行。

> 写下你为什么停在这里，以及下次会用什么词找到它。

## 用一句话试试

翻出最近收藏的一篇文章，先别看标题。你还记得哪一个细节？试着用这个细节去找它，再把原句和自己的理解并排放好。'''),
    ('AI', '慢速计算', '把一周的会议纪要，读成三个问题', ['工作流', '摘要', '实践'], '中',
     '''周一早上，我把上周五份纪要摆在一起，只看三个问题。哪件事已经决定了？哪件事还在等回复？哪件事需要我今天动手？

## 从决定开始

先找出写有截止时间的原句，再核对负责人。没有写明的人和时间，留给下一次讨论。'''),
    ('学术', '自然观察簿', '记录一棵树的四季，需要多少张照片？', ['物候', '观察'], '高',
     '''校园北门有一棵银杏。每周三下午四点，沿着同一块砖的边缘站好，抬起镜头。十月的第三周，最上面的一枝率先变黄了。'''),
    ('学术', '研究手札', '第一次读论文，先给图表配一句话', ['论文阅读', '图表'], '中',
     '''遮住图注，只看横纵坐标。试着用一句话说清楚作者比较了什么，再回头读结论。对照这两句话，常常就能找到下一步要问的问题。'''),
    ('新闻', '河岸通讯', '旧码头的候船室，周末变成了图书馆', ['城市', '公共空间'], '中',
     '''从前用来报船期的黑板上，如今写着一周新书。候船的长椅还在原地，靠窗多了两盏阅读灯。'''),
    ('文学', '风从河面来', '秋天寄来的第一封信', ['散文', '秋天'], '高',
     '''风把一枚梧桐叶塞进自行车的前筐。我骑了很远，它还在。回到家，我把它夹进了那本只读到一半的书。'''),
    ('文学', '纸灯', '散步时，我收集了一条街的声音', ['随笔', '日常'], '中',
     '''早点铺掀起蒸笼，楼上的人拉开窗帘，邮递员按了两下车铃。街道醒来以前，先响起了这些微小的声音。'''),
    ('投资', '时间账本', '一张表看清每年续费的订阅', ['预算', '订阅'], '中',
     '''把散落在不同月份的订阅写进同一张表，列上最近一次使用日期。下次续费前，先问问自己还会不会打开它。'''),
]


def run(root, port):
    # Scope the example to a temporary directory before the reader modules load.
    os.environ['WEFLOW_OUTPUT_DIR'] = str(root)
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
    import generate_html as reader
    from fav_server import FavHandler, ThreadingHTTPServer

    day = root / 'biz-daily' / DATE
    for i, (topic, source, title, tags, relevance, body) in enumerate(ARTICLES):
        folder = day / topic
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f'sample-{i}.md').write_text(
            f'---\ntitle: {title}\nsource: {source}\ntags: [{", ".join(tags)}]\n'
            f'relevance: {relevance}\n---\n\n{body}\n', encoding='utf-8')
    html = reader.generate_html(DATE, reader.collect_articles(str(day)), False, BRIEF)
    (day / 'index.html').write_text(html, encoding='utf-8')
    article = str(day / 'article.html')
    reader.generate_article_viewer(article)
    reader._inline_marked_js(article)

    class DemoHandler(FavHandler):
        date_str, date_dir = DATE, str(day)

        # This example has no remote images or model requests.
        def _handle_proxy(self):
            self.send_error(404)

        def _handle_explain(self):
            self.send_error(404)

    old = Path.cwd()
    try:
        os.chdir(day)
        with ThreadingHTTPServer(('127.0.0.1', port), DemoHandler) as server:
            print(f'Demo: http://127.0.0.1:{server.server_port}/  (Ctrl+C to stop)', flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        os.chdir(old)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=0, help='Default: use an available local port')
    with TemporaryDirectory(prefix='weflow-demo-') as folder:
        run(Path(folder), parser.parse_args().port)
