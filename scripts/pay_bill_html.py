# -*- coding: utf-8 -*-
"""报纸版排版（huashu · 小红书 8 种 · 日报 Daily Paper，还原 ~80%）。

设计来源：huashu-design `assets/style-specimens/xhs/05-daily-paper.jpg`。骨架：
暖米纸底 + 近黑油墨；一切靠细线分层，没有色块/圆角/投影；报头是「小字 → 1px 线 →
巨型宋体 → 双线 → 英文小字 + 版次」；主标题两行宋体大字、一个词压黄色马克笔块；
正文两栏带首字下沉；边上塞 1px 边框的方框；页脚一条细线，左出品右版次。

六版各司其职：头版（总览+趋势+按年）／阶段／结构／商户／逐月／口径。
每版都要塞满——空半页在报纸上算排版事故，所以每版都按"还剩多少高度"配了内容。

只做排版：数据由 `pay_bill.aggregate_for_html()` 给。不引用网络字体，离线可看可打印。
"""
from __future__ import annotations

import html

CSS = """
:root{
  --paper:#f3efe4; --ink:#171510; --ink-soft:#38352c; --muted:#6b6656;
  --rule:#171510; --mark:#f6d64b; --rust:#a5432c;
  --serif:"Songti SC","STSong","SimSun","Source Han Serif SC","Noto Serif CJK SC",Georgia,serif;
  --sans:"PingFang SC","Microsoft YaHei","Hiragino Sans GB","Noto Sans CJK SC",sans-serif;
  --num:Georgia,"Times New Roman",var(--serif);
}
*{box-sizing:border-box}
body{margin:0;background:#d7d2c3;font-family:var(--serif);color:var(--ink);
     -webkit-font-smoothing:antialiased}
.page{width:1242px;height:1660px;margin:30px auto;padding:64px 84px 0;position:relative;
  background:var(--paper);overflow:hidden;
  background-image:radial-gradient(rgba(0,0,0,.022) 1px,transparent 1px);
  background-size:4px 4px;box-shadow:0 16px 42px rgba(0,0,0,.20)}
.page + .page{margin-top:30px}
@media print{
  body{background:#fff}
  .page{margin:0;box-shadow:none;page-break-after:always;break-after:page}
  .page:last-child{page-break-after:auto}
}
.rule{border:0;border-top:1px solid var(--rule);margin:0}
.rule.dbl{border-top:1px solid var(--rule);border-bottom:1px solid var(--rule);height:4px}
.rail{display:flex;justify-content:space-between;align-items:baseline;
  font-family:var(--sans);font-size:15px;letter-spacing:.06em;color:var(--ink-soft)}
.masthead{font-family:var(--serif);font-weight:700;font-size:104px;line-height:1;
  letter-spacing:.12em;margin:14px 0 4px;text-align:center}
.masthead-en{display:flex;justify-content:space-between;font-family:var(--sans);
  font-size:13px;letter-spacing:.4em;color:var(--ink-soft);margin-top:5px}
.headline{font-family:var(--serif);font-weight:700;font-size:70px;line-height:1.14;
  letter-spacing:.01em;margin:22px 0 0}
.page.n2 .headline,.page.n3 .headline{font-size:60px}
mark{background:var(--mark);color:inherit;padding:0 .1em}
.deck{font-family:var(--sans);font-size:21px;line-height:1.6;color:var(--ink-soft);
  margin:14px 0 0}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:0 44px;margin-top:22px}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:0 30px}
.col-rule{border-left:1px solid rgba(23,21,16,.30);padding-left:30px}
.body{font-family:var(--serif);font-size:19.5px;line-height:1.86;text-align:justify}
.body p{margin:0 0 10px}
.body .lead{font-family:var(--sans);font-size:18.5px;line-height:1.8}
.cap{float:left;font-family:var(--serif);font-weight:700;font-size:68px;line-height:.84;
  padding:8px 10px 0 0}
.box{border:1px solid var(--rule);padding:13px 15px}
.box h4{font-family:var(--sans);font-size:13.5px;letter-spacing:.14em;margin:0 0 7px;
  color:var(--muted);font-weight:600}
.box ul{margin:0;padding:0;list-style:none;font-family:var(--sans);font-size:16px;line-height:1.95}
.box li::before{content:"▸ ";color:var(--rust)}
.kicker{font-family:var(--sans);font-size:16px;letter-spacing:.14em;color:var(--rust);
  margin:16px 0 6px}
.num{font-family:var(--num);font-weight:700;letter-spacing:-.01em}
.big{font-size:62px;line-height:.98}
.mid{font-size:38px;line-height:1.05}
.unit{font-family:var(--sans);font-size:16px;letter-spacing:.06em;color:var(--ink-soft)}
.stat{border-top:2px solid var(--rule);padding-top:9px}
.stat .k{font-family:var(--sans);font-size:13.5px;letter-spacing:.12em;color:var(--muted)}
.bars{margin-top:4px}
.bar-row{display:grid;grid-template-columns:142px 1fr 104px;align-items:center;
  gap:12px;padding:5px 0;border-bottom:1px solid rgba(23,21,16,.14);
  font-family:var(--sans);font-size:16.5px}
.bar{height:11px;background:var(--ink);display:block}
.bar-val{text-align:right;font-family:var(--num);font-size:17.5px}
table.t{width:100%;border-collapse:collapse;font-family:var(--sans);font-size:16.5px}
table.t th{text-align:left;font-weight:600;letter-spacing:.08em;color:var(--muted);
  border-bottom:1px solid var(--rule);padding:5px 5px;font-size:13px}
table.t td{padding:6px 5px;border-bottom:1px solid rgba(23,21,16,.13)}
table.t td:first-child{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
table.t td.n{white-space:nowrap;padding-left:14px}
table.t td.n{text-align:right;font-family:var(--num);font-size:17.5px}
.footer{position:absolute;left:84px;right:84px;bottom:38px;display:flex;
  justify-content:space-between;align-items:baseline;font-family:var(--sans);
  font-size:14px;letter-spacing:.06em;color:var(--ink-soft);
  border-top:1px solid var(--rule);padding-top:9px}
.pageno{font-family:var(--num);font-size:17px;letter-spacing:.08em}
.note{font-family:var(--sans);font-size:13px;line-height:1.75;color:var(--muted)}
.legend{display:flex;gap:18px;font-family:var(--sans);font-size:13px;color:var(--muted);
  margin-top:5px}
.mono{font-family:var(--num)}
.months{display:grid;grid-template-columns:repeat(6,1fr);grid-auto-flow:column;
  grid-template-rows:repeat(14,auto);gap:0 18px;margin-top:6px;
  font-family:var(--sans);font-size:12.5px;line-height:1.8;color:var(--ink-soft)}
.months .m{display:flex;justify-content:space-between;gap:6px;
  border-bottom:1px solid rgba(23,21,16,.10)}
.months .m b{font-family:var(--num);font-weight:600;font-size:13.5px;color:var(--ink)}
.strip{display:grid;grid-template-columns:repeat(4,1fr);gap:0 22px;margin-top:8px}
.strip .c{border-top:1px solid var(--rule);padding-top:7px}
.strip .c .v{font-family:var(--num);font-weight:700;font-size:30px;line-height:1}
.strip .c .l{font-family:var(--sans);font-size:12.5px;color:var(--muted);margin-top:5px}
.years{margin-top:6px}
.yb{display:grid;grid-template-columns:56px 1fr 84px;align-items:center;gap:12px;
  font-family:var(--sans);font-size:15px;padding:3px 0}
.ybar{height:9px;background:rgba(23,21,16,.12);display:block}
.ybar i{display:block;height:9px;background:var(--ink)}
.yb b{text-align:right;font-family:var(--num);font-size:15.5px}
.cmp{margin-top:10px}
.cmp-row{display:grid;grid-template-columns:150px 1fr 92px;align-items:center;gap:14px;
  padding:7px 0;font-family:var(--sans);font-size:15.5px}
.track{position:relative;height:16px;background:rgba(23,21,16,.10);display:block}
.track i{position:absolute;left:0;top:0;height:16px;background:var(--ink);display:block}
.track i.mut{background:rgba(23,21,16,.45)}
.track .band{position:absolute;top:-3px;height:22px;background:rgba(165,67,44,.14);
  border-left:1px dashed rgba(165,67,44,.55);border-right:1px dashed rgba(165,67,44,.55)}
.track .mk{position:absolute;top:-5px;width:1px;height:26px;background:var(--rust)}
.cmp-val{text-align:right;font-family:var(--num);font-size:17px}
.cmp-scale{display:grid;grid-template-columns:150px 1fr 92px;gap:14px;font-family:var(--sans);
  font-size:12px;color:var(--muted)}
.cmp-scale .ticks{display:flex;justify-content:space-between}
.cmd{font-family:var(--num);font-size:12px;line-height:1.7;white-space:pre-wrap;
  word-break:break-all;color:var(--ink-soft);margin:0}
"""


def _e(s) -> str:
    return html.escape(str(s))


def _money(v: float) -> str:
    return '%.2f' % v if abs(v) < 1000 else '{:,.0f}'.format(v)


def _int(v: float) -> str:
    return '{:,.0f}'.format(v)


def _plain(name: str) -> str:
    """把 emoji 从商户名里去掉：这份排版是单色印刷风，彩色 emoji 会破坏整体。"""
    out = []
    for ch in str(name):
        o = ord(ch)
        if o > 0x2000 and not (0x3000 <= o <= 0x9FFF) and not (0xFF00 <= o <= 0xFF60):
            continue
        out.append(ch)
    return ''.join(out).strip() or str(name)


def _svg_trend(months, w=984, h=190):
    if not months:
        return ''
    vals = [v for _, v in months]
    top = max(vals) or 1
    pad_l, pad_r, pad_t, pad_b = 6, 6, 36, 22
    iw, ih = w - pad_l - pad_r, h - pad_t - pad_b
    n = len(months)

    def pt(i, v):
        return pad_l + iw * i / max(1, n - 1), pad_t + ih * (1 - v / top)

    pts = [pt(i, v) for i, (_, v) in enumerate(months)]
    line = ' '.join('%.1f,%.1f' % p for p in pts)
    area = ('%.1f,%.1f ' % (pad_l, pad_t + ih)) + line + (' %.1f,%.1f' % (pad_l + iw, pad_t + ih))
    pi = max(range(n), key=lambda i: vals[i])
    px, py = pts[pi]
    # 只标每年 1 月，避免刻度疏密不均
    ticks = []
    for i, (k, _) in enumerate(months):
        if k.endswith('-01'):
            x, _y = pt(i, 0)
            ticks.append('<text x="%.1f" y="%d" font-size="12.5" fill="#6b6656" '
                         'font-family="sans-serif" text-anchor="middle">%s</text>'
                         % (x, h - 5, _e(k[:4])))
    return f"""<svg viewBox="0 0 {w} {h}" width="100%" height="{h}" role="img">
<line x1="{pad_l}" y1="{pad_t + ih}" x2="{pad_l + iw}" y2="{pad_t + ih}"
      stroke="#171510" stroke-width="1"/>
<polygon points="{area}" fill="rgba(23,21,16,.09)"/>
<polyline points="{line}" fill="none" stroke="#171510" stroke-width="2"/>
<circle cx="{px:.1f}" cy="{py:.1f}" r="4" fill="#a5432c"/>
<text x="{px:.1f}" y="{py - 9:.1f}" font-size="13.5" fill="#a5432c" text-anchor="middle"
      font-family="sans-serif">{_e(months[pi][0])} · {_money(vals[pi])} 元</text>
{''.join(ticks)}</svg>"""


def render_html(agg: dict) -> str:
    P = []
    st = agg['stage']

    # ------------------------------------------------------------ 01 头版
    stats = ''.join(
        f'<div class="stat"><div class="k">{_e(k)}</div>'
        f'<div class="num mid">{_e(v)}<span class="unit"> {_e(u)}</span></div></div>'
        for k, v, u in [
            ('总支出', _money(agg['spendTotal']), '元'),
            ('净支出（扣退款）', _money(agg['spendNet']), '元'),
            ('笔数', _int(agg['spendCount']), '笔'),
            ('单笔中位数', '%.2f' % agg['median'], '元'),
        ])
    strip = ''.join(
        f'<div class="c"><div class="v">{_e(_int(s["monthly"]))}</div>'
        f'<div class="l">{_e(s["short"])} 月均（元）</div></div>' for s in st)
    P.append(f"""
<section class="page n1">
  <div class="rail"><span>{_e(agg['sourceText'])} · 合并账本</span>
    <span>{_e(agg['today'])}</span></div>
  <hr class="rule" style="margin-top:8px">
  <h1 class="masthead">支付日报</h1>
  <hr class="rule dbl">
  <div class="masthead-en"><span>THE WECHAT PAY DAILY</span><span>头版</span></div>

  <h2 class="headline">七年 <mark>{_e(agg['wan'])} 万元</mark><br>钱都花在哪了</h2>
  <p class="deck">{_e(agg['deck'])}</p>

  <div class="cols">
    <div>
      <div class="box">
        <h4>要闻导读</h4>
        <ul>
          <li>总支出 {_e(_money(agg['spendTotal']))} 元，{_e(_int(agg['spendCount']))} 笔</li>
          <li>本科 {_e(_int(st[1]['monthly']))} → 研究生 {_e(_int(st[2]['monthly']))} 元/月</li>
          <li>{_e(agg['topCatName'])} 第一，占 {_e('%.1f%%' % agg['topCatPct'])}</li>
          <li>零交易月：{_e(agg['zeroText'])}</li>
        </ul>
      </div>
      <div class="strip">{strip}</div>
    </div>
    <div class="col-rule body">
      <span class="cap">七</span>
      <p class="lead">年间，这只钱包一共动过 {_e(_int(agg['spendCount']))} 次。这里不算“应该花多少”，
      只把钱按时间、按身份、按去处摊开：食堂一顿 {_e('%.2f' % agg['canteenAvg'])} 元，
      学费一笔 9,500 元，都在同一本账上。</p>
      <p class="lead">口径先说清：只统计“支出”；退款单列并从净支出里扣；零钱提现、充值这类中性
      交易不计入；同一区间导两次的账单按交易单号去重。</p>
      <p class="lead">时间跨度 {_e(agg['range'])}，日均 {_e('%.0f' % agg['perDay'])} 元。</p>
    </div>
  </div>

  <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 44px;margin-top:18px">
    {stats}
  </div>

  <div style="margin-top:16px">
    <hr class="rule">
    <div class="legend" style="justify-content:space-between">
      <span>月度支出（{_e(agg['monthRange'])}）</span>
      <span>红点＝这七年的峰值月</span></div>
    {_svg_trend(agg['months'])}
  </div>

  <div style="margin-top:8px">
    <hr class="rule" style="margin-bottom:8px">
    <div class="legend" style="justify-content:space-between;margin-top:0">
      <span>按年支出</span><span>条形＝相对最高的一年</span></div>
    <div class="years">{agg['yearBars']}</div>
  </div>

  <div class="footer"><span>weflow-cli · pay_bill 出品</span>
    <span class="pageno">01 / 08</span></div>
</section>""")

    # ------------------------------------------------------------ 02 阶段
    cards = ''.join(f"""
    <div>
      <div class="kicker" style="margin-top:0">{_e(s['label'])}</div>
      <div class="num big">{_e(_int(s['monthly']))}<span class="unit"> 元/月</span></div>
      <div class="note" style="margin-top:4px">{_e(s['range'])}<br>
        有记录 {s['covered']} 个月 · 合计 {_e(_money(s['total']))} 元 · {_e(_int(s['count']))} 笔</div>
      <hr class="rule" style="margin:9px 0">
      <div class="note">生活月均（剔学费与人情）
        <span class="num" style="font-size:23px;color:#171510">{_e(_int(s['lifeMonthly']))}</span> 元</div>
      <div class="note" style="margin-top:4px">笔均 {_e('%.2f' % s['avg'])} 元 ·
        最大单笔 {_e(_money(s['max']))} 元</div>
    </div>""" for s in st)
    cmp_strip = ''.join(
        f'<div class="c"><div class="v">{_e(v)}</div><div class="l">{_e(l)}</div></div>'
        for v, l in agg['stageCompare'])
    P.append(f"""
<section class="page n2">
  <div class="rail"><span>支付日报</span><span>第二版 · 阶段</span></div>
  <hr class="rule" style="margin-top:8px">
  <div class="kicker">对账 · 同一只钱包的三段身份</div>
  <h2 class="headline">高中每月 {_e(_int(st[0]['monthly']))} 元，<br>
    研究生 <mark>{_e(_int(st[2]['monthly']))} 元</mark></h2>
  <p class="deck">月均按<b>有记录的月份</b>算——缺口那几个月不摊进分母，否则均值会被稀释成假的。</p>

  <div class="grid3" style="margin-top:22px">{cards}</div>

  <hr class="rule" style="margin:22px 0 12px">
  <div class="cols">
    <div class="body"><p class="lead">{_e(agg['stageNarrative'][0])}</p>
      <p class="lead">{_e(agg['summaryParas'][0])}</p></div>
    <div class="col-rule body"><p class="lead">{_e(agg['stageNarrative'][1])}</p>
      <p class="lead">{_e(agg['summaryParas'][1])}</p></div>
  </div>

  <div class="box" style="margin-top:18px">
    <h4>各阶段前 5 类（占该阶段支出）</h4>
    <table class="t"><thead><tr><th>类别</th><th style="text-align:right">高中</th>
      <th style="text-align:right">本科</th><th style="text-align:right">研究生</th></tr></thead>
      <tbody>{agg['stageCatRows']}</tbody></table>
    <p class="note" style="margin:8px 0 0">分母是该阶段的<b>全部支出</b>，不是这五类之和——
      两类都算进去会把占比放大成假的（这一版早先就错在这里）。</p>
  </div>

  <div style="margin-top:16px">
    <div class="legend"><span>对照 · 本科 vs 研究生</span></div>
    <div class="strip">{cmp_strip}</div>
  </div>

  <div class="footer"><span>口径：支出，不含退款与中性交易</span>
    <span class="pageno">02 / 08</span></div>
</section>""")

    # ------------------------------------------------------------ 03 结构
    bars = ''.join(
        f'<div class="bar-row"><span>{_e(c["name"])}</span>'
        f'<span><span class="bar" style="width:{c["pct"]:.1f}%"></span></span>'
        f'<span class="bar-val">{_e(_money(c["amount"]))}</span></div>'
        for c in agg['cats'])
    P.append(f"""
<section class="page n3">
  <div class="rail"><span>支付日报</span><span>第三版 · 结构</span></div>
  <hr class="rule" style="margin-top:8px">
  <div class="kicker">去处 · 钱流向了哪几类</div>
  <h2 class="headline">食堂 {_e(_int(agg['canteenCount']))} 笔，<br>
    每笔 <mark>{_e('%.2f' % agg['canteenAvg'])} 元</mark></h2>
  <p class="deck">“校内餐饮”“校内一卡通”“学费与住宿”是三个不同的口袋：前两个是日常，
    最后一个是每学年开学那几笔。</p>

  <div class="cols" style="margin-top:20px;gap:50px">
    <div>
      <h4 class="note" style="letter-spacing:.14em">按类别（条形＝相对第一名的金额）</h4>
      <div class="bars">{bars}</div>
      <div class="legend"><span>总支出 {_e(_money(agg['spendTotal']))} 元</span>
        <span>共 {_e(_int(agg['spendCount']))} 笔</span></div>
    </div>
    <div class="col-rule">
      <div class="box"><h4>支付方式</h4>
        <table class="t"><tbody>{agg['payRows']}</tbody></table>
      </div>
      <div style="margin-top:20px">
        <h4 class="note" style="letter-spacing:.14em">消费节奏</h4>
        <p class="body" style="font-size:17.5px">最常下单的时段：<b>{_e(agg['hourTop'])}</b>；
          一周里 <b>{_e(agg['weekdayTop'])}</b> 笔数最多。笔均 {_e('%.2f' % agg['avgTicket'])} 元——
          食堂把均值压得很低，网购把大额集中在少数几笔。</p>
      </div>
      <div class="box" style="margin-top:16px">
        <h4>一句话</h4>
        <p class="note" style="margin:0">日常开销（餐饮＋超市＋一卡通＋交通＋订阅）合计
          {_e(_money(agg['dailyTotal']))} 元，占 {_e('%.0f%%' % agg['dailyPct'])}；
          剩下的是学费与人情往来这类“事件性支出”。</p>
      </div>
    </div>
  </div>

  <hr class="rule" style="margin:20px 0 10px">
  <h4 class="note" style="letter-spacing:.14em">按年</h4>
  <table class="t"><thead><tr><th>年</th><th style="text-align:right">支出</th>
    <th style="text-align:right">笔数</th><th style="text-align:right">单笔均</th>
    <th style="width:30%">相对峰值</th></tr></thead><tbody>{agg['yearRows']}</tbody></table>

  <div style="margin-top:16px">
    <h4 class="note" style="letter-spacing:.14em">单笔最大的 10 笔</h4>
    <table class="t"><thead><tr><th>日期</th><th>商户</th><th>类别</th>
      <th style="text-align:right">金额</th></tr></thead><tbody>{agg['bigRows']}</tbody></table>
  </div>

  <div class="footer"><span>分类靠关键词映射，可改：--map</span>
    <span class="pageno">03 / 08</span></div>
</section>""")

    # ------------------------------------------------------------ 04 商户
    conc = ''.join(
        f'<div class="c"><div class="v">{_e(v)}</div><div class="l">{_e(l)}</div></div>'
        for v, l in [(f'{agg["top1Share"]:.0f}%', '第一名占比'),
                     (f'{agg["top5Share"]:.0f}%', '前五名占比'),
                     (_int(agg['aliasCount']), '去重后商户数'),
                     (_int(agg['tailCount']), '长尾商户（<500 元）')])
    P.append(f"""
<section class="page n2">
  <div class="rail"><span>支付日报</span><span>第四版 · 商户</span></div>
  <hr class="rule" style="margin-top:8px">
  <div class="kicker">明细 · 谁收走了这笔钱</div>
  <h2 class="headline">钱主要给了<br>哪几个地方</h2>
  <p class="deck">商户名先归一化再排：{_e(_int(agg['aliasCount']))} 个原始商户名被并成了更少的去处，
    否则“TOP 商户”里全是食堂窗口编号。</p>

  <div class="cols" style="margin-top:20px;gap:50px">
    <div>
      <h4 class="note" style="letter-spacing:.14em">商户排行</h4>
      <table class="t"><thead><tr><th>商户</th><th style="text-align:right">金额</th>
        <th style="text-align:right">笔数</th></tr></thead><tbody>{agg['merchantRows']}</tbody></table>
    </div>
    <div class="col-rule">
      <h4 class="note" style="letter-spacing:.14em">周期性扣费（≥3 个月都有记录）</h4>
      <table class="t"><thead><tr><th>商户</th><th style="text-align:right">累计</th>
        <th style="text-align:right">月数</th></tr></thead><tbody>{agg['subRows']}</tbody></table>
      <p class="note" style="margin-top:8px">这一列里既有真订阅（API、游戏平台、网盘），
        也有每月固定的饭钱与话费。区分办法看笔均：几十元、每月一次才像订阅；
        笔均几元的多半是食堂。</p>
    </div>
  </div>

  <div style="margin-top:18px">
    <div class="legend"><span>集中度 · 这笔钱有多集中</span></div>
    <div class="strip">{conc}</div>
  </div>

  <div class="box" style="margin-top:16px">
    <h4>读法</h4>
    <p class="note" style="margin:0">校内两家（华工 + 福大）合计
      {_e(_money(agg['schoolTotal']))} 元，占 {_e('%.0f%%' % agg['schoolPct'])}——
      这不是“花给了学校”，而是食堂、一卡通、学费都走学校的收款账户。
      真正能省的部分在别处：网购与游戏合计
      {_e(_money(agg['discretionaryTotal']))} 元，占 {_e('%.0f%%' % agg['discretionaryPct'])}。</p>
  </div>

  <div class="footer"><span>金额已四舍五入到元</span>
    <span class="pageno">04 / 08</span></div>
</section>""")

    # ------------------------------------------------------------ 05 逐月
    P.append(f"""
<section class="page">
  <div class="rail"><span>支付日报</span><span>第五版 · 逐月</span></div>
  <hr class="rule" style="margin-top:8px">
  <div class="kicker">账目 · 每一个月</div>
  <h2 class="headline">{_e(agg['monthCount'])} 个月的账，<br>
    峰值在 <mark>{_e(agg['peakMonth'])}</mark></h2>
  <p class="deck">这个账号的支出有清楚的“开学尖峰”：每年 8—9 月都会翘一次，学费与搬家都挤在那几周。</p>

  <hr class="rule" style="margin:16px 0 8px">
  <div class="months">{agg['monthCells']}</div>

  <div style="margin-top:20px">
    <div class="legend"><span>峰值对照 · 支出最高的 6 个月</span></div>
    <table class="t"><thead><tr><th>月份</th><th style="text-align:right">支出</th>
      <th style="text-align:right">笔数</th><th>主要构成</th></tr></thead>
      <tbody>{agg['peakRows']}</tbody></table>
  </div>

  <div style="margin-top:16px">
    <div class="legend"><span>开学月（8—9 月）与平常月的差距 · 倍数＝开学月的月均 ÷ 其余月份均值</span></div>
    <table class="t"><thead><tr><th>年</th><th style="text-align:right">8—9 月合计</th>
      <th style="text-align:right">其余月份均值</th><th style="text-align:right">倍数</th></tr></thead>
      <tbody>{agg['seasonRows']}</tbody></table>
  </div>

  <div class="box" style="margin-top:14px">
    <h4>尖峰由什么构成</h4>
    <p class="note" style="margin:0">{_e(agg['spikeText'])}</p>
  </div>

  <div class="footer"><span>明细口径与第三、四版一致</span>
    <span class="pageno">05 / 08</span></div>
</section>""")

    # ------------------------------------------------------------ 06 口径
    P.append(f"""
<section class="page n2">
  <div class="rail"><span>支付日报</span><span>第六版 · 口径</span></div>
  <hr class="rule" style="margin-top:8px">
  <div class="kicker">交代 · 这些数是怎么来的</div>
  <h2 class="headline">口径、缺口，<br>以及怎么复现</h2>

  <div class="cols" style="margin-top:18px">
    <div class="body">
      <span class="cap">账</span>
      <p class="lead">单来自微信支付的官方导出（用途选“用于个人对账”），一共 {agg['fileCount']} 份、
      原始 {_e(_int(agg['rawRows']))} 条；按交易单号去掉重叠区间的 {_e(_int(agg['duplicates']))}
      条重复，剩 {_e(_int(agg['rows']))} 条。</p>
      <p class="lead">“支出”取所有支出方向的交易（含后来被部分退款的原始消费）；“退款”
      {_e(_money(agg['refundTotal']))} 元（{_e(_int(agg['refundCount']))} 笔）只取收入方向的
      退款入账，单列并从净支出里扣除。零钱提现、充值这类中性交易两边都不进。</p>
      <p class="lead">分类靠关键词映射，不是模型分类——可复现、可审计、也能用
      <span class="mono">--map</span> 覆盖。</p>
    </div>
    <div class="col-rule">
      <div class="box"><h4>来源拆分</h4>
        <table class="t"><thead><tr><th>来源</th><th style="text-align:right">份数</th>
          <th style="text-align:right">支出</th><th style="text-align:right">净支出</th>
          <th style="text-align:right">收入</th></tr></thead>
          <tbody>{agg['sourceRowsShort']}</tbody></table>
        <p class="note" style="margin:6px 0 0">支付宝只占 {_e('%.0f%%' % agg['alipayShare'])}——
          主力仍是微信。两边口径已对齐（见下）。</p>
      </div>
    </div>
  </div>

  <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:0 26px;margin-top:14px">
    <div class="box"><h4>缺口</h4>
      <p class="note" style="margin:0"><b>没有账单覆盖的月份</b>：{_e(agg['uncoveredText'])}；
        <b>有账单覆盖但零交易的月份</b>：{_e(agg['zeroText'])}。两者不是一回事：前者要去补一份账单，
        后者是那几个月真的没发生交易——所以 2020 年的年度对比偏低是"没花钱"，不是"没数据"。</p>
    </div>
    <div class="box"><h4>复现</h4>
      <p class="cmd">python scripts/pay_bill.py report \\
  --stage "高中:..2020-08-31" \\
  --stage "本科:2020-09-01..2024-06-30" \\
  --stage "研究生:2024-09-01.." \\
  --html output/pay-report.html</p>
    </div>
  </div>

  <div class="box" style="margin-top:12px">
    <h4>分类规则（内置关键词，前 4 个）</h4>
    <table class="t"><tbody>{agg['rulesRows']}</tbody></table>
    <p class="note" style="margin:6px 0 0">先匹配到的赢；「校内商户 + 金额 ≥800」一律归
      「学费与住宿」，否则归「校内一卡通」——这条兜底按金额判断，不是按关键词。</p>
  </div>

  <div class="box" style="margin-top:12px">
    <h4>隐私</h4>
    <p class="note" style="margin:0">账单只在本机读取与统计，未上传任何服务；这份报告里不出现交易单号、
      商户单号与任何一条聊天内容，只保留金额、时间、归一化后的商户名与类别。
      对账方式：每份账单第 7–10 行自带「共 N 笔 / 收入 / 支出 / 中性」汇总，逐份核对我解析出的
      笔数与金额，微信 8 份、支付宝 6 份逐份一致（见仓库里的对账脚本）。</p>
  </div>

  <div class="footer"><span>weflow-cli · pay_bill 出品</span>
    <span class="pageno">06 / 08</span></div>
</section>""")

    # ------------------------------------------------------------ 07 对标
    # 口径：生活费 = 总支出 − 学费与住宿 − 交通出行 − （借出 + 明确代收 + 大额待定）
    # 人情里的「红包/赠与」保留。外部基准：麦可思 2025 月均 1,744 元（扣学费与家校往返交通）；
    # 一线城市硕士 2,500–3,500（机构估算）。
    NATIONAL = 1744
    BAND = (2500, 3500)
    SCALE = 4200.0
    band_left = BAND[0] / SCALE * 100
    band_w = (BAND[1] - BAND[0]) / SCALE * 100
    nat_pos = NATIONAL / SCALE * 100
    band_html = ('<span class="band" style="left:%.1f%%;width:%.1f%%"></span>'
                 '<span class="mk" style="left:%.1f%%"></span>' % (band_left, band_w, nat_pos))

    rows_html = []
    for b in agg['bench']:
        for key, label, cls_ in (('lifeStrict', '严口径', ''),
                                 ('life', '含全部人情', 'mut')):
            v = b[key]
            rows_html.append(
                '<div class="cmp-row"><span>%s · %s</span>'
                '<span class="track">%s<i class="%s" style="width:%.1f%%"></i></span>'
                '<span class="cmp-val">%s</span></div>'
                % (_e(b['name'].split('（')[0]), label, band_html, cls_,
                   min(100, v / SCALE * 100), _e('%.0f' % v)))

    lib = agg['bench'][1] if len(agg['bench']) > 2 else None
    grd = agg['bench'][2] if len(agg['bench']) > 2 else None
    up_lib = (lib['lifeStrict'] / NATIONAL - 1) * 100 if lib else 0
    up_grd = (grd['lifeStrict'] / NATIONAL - 1) * 100 if grd else 0

    bench_row = ''.join(
        '<tr><td>%s</td><td class="n">%s</td><td class="n">%s</td><td class="n">%s</td>'
        '<td class="n">%s</td><td class="n">%s</td><td class="n">%s</td>'
        '<td class="n">%s</td></tr>'
        % (_e(b['name']), _e('%.0f' % b['tuition']), _e('%.0f' % b['cityAll']),
           _e('%.0f' % b['gift']),
           _e('%.0f' % (b['loan'] + b['daishou'] + b['big'])),
           _e('**%.0f**' % b['lifeStrict']).replace('**', ''),
           _e('%.0f' % b['life']),
           _e('%+.0f%%' % ((b['lifeStrict'] / NATIONAL - 1) * 100)))
        for b in agg['bench'])

    P.append(f"""
<section class="page n2">
  <div class="rail"><span>支付日报</span><span>第七版 · 对标</span></div>
  <hr class="rule" style="margin-top:8px">
  <div class="kicker">对标 · 把“人情”拆清楚再比</div>
  <h2 class="headline">扣掉学费、交通与借还，<br>本科高 <mark>{_e('%.0f%%' % up_lib)}</mark>、研究生高 {_e('%.0f%%' % up_grd)}</h2>
  <p class="deck">“人情往来”是个兜底类目：里面混着红包、班费代收、借出去又收回来的钱。
    这里把<b>借款</b>、<b>代收</b>，以及<b>宿舍群体收款里不属于我的那 3/4</b> 剔掉。</p>

  <div style="margin-top:10px">
    <div class="legend" style="justify-content:space-between">
      <span>月均（元）· 红线＝全国均值 1,744 · 浅带＝一线硕士 2,500–3,500</span>
      <span>刻度 0–4,200</span></div>
    <div class="cmp">{''.join(rows_html)}</div>
    <div class="cmp-scale"><span></span>
      <span class="ticks"><span>0</span><span>1,000</span><span>2,000</span><span>3,000</span><span>4,000</span></span>
      <span></span></div>
  </div>

  <table class="t" style="margin-top:8px"><thead><tr><th>阶段</th>
    <th style="text-align:right">学费/月</th><th style="text-align:right">交通/月</th>
    <th style="text-align:right">红包/月</th><th style="text-align:right">借款+代收+他人分摊</th>
    <th style="text-align:right">生活费(严)</th><th style="text-align:right">含全部人情</th>
    <th style="text-align:right">vs 全国</th></tr></thead>
    <tbody>{bench_row}</tbody></table>

  <div class="cols" style="margin-top:12px">
    <div class="body">
      <p class="lead">本科 <b>{_e('%.0f' % lib['lifeStrict']) if lib else ''}</b> 元/月、研究生
        <b>{_e('%.0f' % grd['lifeStrict']) if grd else ''}</b> 元/月。研究生这一档落在一线硕士
        区间（2,500–3,500）的中段，本科仍高于全国均值 {_e('%.0f%%' % up_lib)}。</p>
      <p class="lead">和“含全部人情”相比，严口径把本科砍掉约
        {_e('%.0f' % (lib['life'] - lib['lifeStrict'])) if lib else ''} 元/月、研究生砍掉约
        {_e('%.0f' % (grd['life'] - grd['lifeStrict'])) if grd else ''} 元/月——这部分不是消费，
        是<b>钱换了个口袋</b>（借出、代收、待定性转账）。</p>
    </div>
    <div class="col-rule">
      <h4 class="note" style="letter-spacing:.14em">人情往来按证据拆（全期）</h4>
      <table class="t"><tbody>{agg['humanRows']}</tbody></table>
      <p class="note" style="margin-top:6px">③ 借款有两条证据：<b>本人确认的借款对象</b>（5 人），以及<b>同对象、金额±5%、±90 天内有反向
        进账</b>。对象级优先——借钱也会用红包（某位借款人 50 笔里 48 笔走的是红包），只看类型会漏。</p>
    </div>
  </div>

  <div class="box" style="margin-top:10px">
    <h4>基准与来源</h4>
    <p class="note" style="margin:0">
      ① <b>全国均值 1,744 元/月</b>：麦可思《2025 年在校大学生消费行为研究》，2,783 样本
      （高职 715 / 本科 1,466 / 研究生 602），扣学费与家校往返交通。<br>
      ② <b>一线城市硕士 2,500–3,500 元/月</b>：机构估算，非官方统计。<br>
      ③ 借款对象的资金回流在收入侧共 47 笔 8,595.84 元，已单独标注；它不参与支出统计，也不当收入看。
    </p>
  </div>

  <div class="footer"><span>口径：扣学费、交通、借款、代收；红包保留</span>
    <span class="pageno">07 / 08</span></div>
</section>""")

    # ------------------------------------------------------------ 08 总账
    P.append(f"""
<section class="page n1">
  <div class="rail"><span>支付日报</span><span>第八版 · 总账</span></div>
  <hr class="rule" style="margin-top:8px">
  <div class="kicker">总账 · 扣掉学费与交通之后，我到底花了多少</div>
  <h2 class="headline">七年生活总花费<br><mark>{_e('{:,.0f}'.format(agg['finalTotal']))} 元</mark></h2>
  <p class="deck">从总支出里逐项扣：<b>学费、书本费、已经还回来的借款、交通、纯班费代收</b>。
    没还回来的借款（李鑫那类）算我自己花掉的损失，不扣；宿舍费与水电按你的意思全算个人。</p>

  <div class="cols" style="margin-top:18px;gap:48px">
    <div>
      <h4 class="note" style="letter-spacing:.14em">扣减过程</h4>
      <table class="t"><tbody>{agg['ladderRows']}</tbody></table>
    </div>
    <div class="col-rule">
      <h4 class="note" style="letter-spacing:.14em">结果</h4>
      <div class="stat">
        <div class="k">个人生活总花费（7 年）</div>
        <div class="num big">{_e('{:,.0f}'.format(agg['finalTotal']))}<span class="unit"> 元</span></div>
      </div>
      <div class="strip" style="margin-top:14px">
        <div class="c"><div class="v">{_e('{:,.0f}'.format(agg['finalMonthly']))}</div>
          <div class="l">月均（元）</div></div>
        <div class="c"><div class="v">{_e('{:,.0f}'.format(agg['finalYearly']))}</div>
          <div class="l">年均（元）</div></div>
        <div class="c"><div class="v">{_e('%.0f' % agg['finalDaily'])}</div>
          <div class="l">日均（元）</div></div>
        <div class="c"><div class="v">{_e('%.2f' % (agg['finalTotal'] / agg['spendTotal'] * 100))}%</div>
          <div class="l">占总支出比例</div></div>
      </div>
      <p class="note" style="margin-top:12px">月均的分母是<b>有记录的 82 个月</b>（2019-12、2020-05、2020-06
        零交易，不进分母）；日均按 2,503 天算。学费只扣了账单里能看到的 35,358.99 元——
        福大四年只在微信里付过 1 笔，其余年份的学费不在这两份账单里，所以这个“总花费”对本科阶段<b>偏高</b>。</p>
    </div>
  </div>

  <div class="box" style="margin-top:16px">
    <h4>这个数的口径（一句话能复述）</h4>
    <p class="note" style="margin:0">
      总支出 {_e('{:,.2f}'.format(agg['spendTotal']))}
      − 学费 {_e('{:,.2f}'.format(agg['tuitionTotal']))}
      − 书本费 {_e('{:,.2f}'.format(agg['bookTotal']))}
      − 已还借款 {_e('{:,.2f}'.format(agg['repaidTotal']))}
      − 交通 {_e('{:,.2f}'.format(agg['trafficTotal']))}
      − 纯班费 {_e('{:,.2f}'.format(agg['daishouTotal']))}
      = <b>{_e('{:,.2f}'.format(agg['finalTotal']))} 元</b>。<br>
      没扣的：未还且未剔除的借款 {_e('{:,.2f}'.format(agg['unrepaidLeft']))} 元（算我的损失）、
      宿舍费与水电、群体收款里他人份额；打印费 352.09 元单列（算不算“书本费”另议）。
      不含退款（已从净额扣）、中性交易（提现/充值/余额宝，两边都不进）、任何未从这两个渠道付过的钱。
    </p>
  </div>

  <div class="footer"><span>口径：扣学费、书本费、已还借款、交通、班费；未还借款算个人</span>
    <span class="pageno">08 / 08</span></div>
</section>""")

    return ('<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8">\n'
            '<title>支付日报 · 微信支付消费报告</title>\n'
            f'<style>{CSS}</style></head>\n<body>' + ''.join(P) + '</body></html>\n')
