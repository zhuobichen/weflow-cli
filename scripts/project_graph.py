"""项目模块依赖图谱（只读源码，生成可交互 HTML，便于管理项目）。

与 `wiki graph`（知识库概念图）不同：这张图画的是**本项目代码模块之间的 import 依赖**——
src/core、src/services、src/utils、bin/commands、scripts 等谁依赖谁、哪些模块被依赖最多、
哪些是 god-file（行数大）、命令域怎么挂。双击生成的 HTML 即可看（自包含、离线、无外部依赖）。

用法：
  python scripts/project_graph.py                 # 生成 output/project-graph.html
  python scripts/project_graph.py --out <path>
  python scripts/project_graph.py --json          # 只输出图数据（节点/边/统计）
  python scripts/project_graph.py --open          # 生成后用默认浏览器打开

只读：仅解析 import 语句与行数，不执行任何项目代码、不联网。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

from _cli import emit, fail  # noqa: E402  （脚本同在 scripts/，运行时该目录在 sys.path）

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 扫描范围：TS（src/bin/mcp-server）+ Python（scripts 顶层与领域子包）
TS_DIRS = ['src', 'bin', 'mcp-server']
PY_DIRS = ['scripts']
# WP4（D-285）：重型脚本的领域子包（见 docs/PROJECT_LAYOUT.md layout-v5）
PY_DOMAIN_DIRS = ('db', 'export', 'daily', 'wiki', 'search', 'eval')

TS_IMPORT = re.compile(r"""(?:from\s+|import\s*\(\s*|import\s+)['"](\.[^'"]+)['"]""")
PY_IMPORT = re.compile(r"""^\s*(?:from\s+([a-zA-Z_][\w]*)\s+import|import\s+([a-zA-Z_][\w]*))""", re.M)

GROUP_COLORS = {
    'src/core': '#e6194b', 'src/services': '#3cb44b', 'src/utils': '#4363d8',
    'src/panel': '#f58231', 'src/types': '#911eb4', 'bin': '#42d4f4',
    'bin/commands': '#f032e6', 'mcp-server': '#bfef45', 'scripts': '#fabed4',
    'other': '#9a9a9a',
}


def group_of(rel: str) -> str:
    parts = rel.replace('\\', '/').split('/')
    if parts[0] == 'bin' and len(parts) > 2 and parts[1] == 'commands':
        return 'bin/commands'
    if parts[0] == 'src' and len(parts) > 2:
        return f'src/{parts[1]}'
    if parts[0] in ('bin', 'mcp-server', 'scripts'):
        return parts[0]
    return 'other'


def count_lines(path: str) -> int:
    try:
        with open(path, encoding='utf-8', errors='replace') as f:
            return sum(1 for _ in f)
    except OSError:
        return 0


def resolve_ts(importer_rel: str, spec: str, root: str = ROOT) -> str | None:
    """把 './x.js' / '../utils/y.js' 解析成项目内相对路径（.js→.ts）。"""
    base = os.path.dirname(importer_rel)
    target = os.path.normpath(os.path.join(base, spec)).replace('\\', '/')
    if target.endswith('.js'):
        target = target[:-3] + '.ts'
    if os.path.isfile(os.path.join(root, target)):
        return target
    # 目录 import（index）
    for cand in (target + '.ts', os.path.join(target, 'index.ts')):
        if os.path.isfile(os.path.join(root, cand)):
            return cand.replace('\\', '/')
    return None


def collect(root: str = ROOT):
    nodes = {}   # rel -> {group, lines}
    edges = set()  # (importer, imported)

    # TS
    for d in TS_DIRS:
        base_dir = os.path.join(root, d)
        if not os.path.isdir(base_dir):
            continue
        for cur, _dirs, files in os.walk(base_dir):
            if 'node_modules' in cur or 'dist' in cur:
                continue
            for name in files:
                if not name.endswith('.ts') or name.endswith('.d.ts'):
                    continue
                full = os.path.join(cur, name)
                rel = os.path.relpath(full, root).replace('\\', '/')
                nodes[rel] = {'group': group_of(rel), 'lines': count_lines(full)}
                try:
                    text = open(full, encoding='utf-8', errors='replace').read()
                except OSError:
                    continue
                for m in TS_IMPORT.finditer(text):
                    tgt = resolve_ts(rel, m.group(1), root)
                    if tgt and tgt != rel:
                        edges.add((rel, tgt))

    # Python（只认 scripts 内的本地模块；领域子包里的同名实现接管顶层模块名，
    # 顶层薄转发壳不单独成节点 —— 否则依赖边全指向壳，实现看起来"没人依赖"）
    py_modules = {}
    for d in PY_DIRS:
        scripts_dir = os.path.join(root, d)
        if not os.path.isdir(scripts_dir):
            continue
        top = {}
        for name in os.listdir(scripts_dir):
            if name.endswith('.py'):
                top[name[:-3]] = f'{d}/{name}'
        nested = {}
        for sub in PY_DOMAIN_DIRS:
            subdir = os.path.join(scripts_dir, sub)
            if not os.path.isdir(subdir):
                continue
            for name in sorted(os.listdir(subdir)):
                if name.endswith('.py'):
                    nested[name[:-3]] = f'{d}/{sub}/{name}'
        for mod, rel in top.items():
            if mod not in nested:
                py_modules[mod] = rel
        py_modules.update(nested)
    for mod, rel in py_modules.items():
        full = os.path.join(root, rel)
        nodes[rel] = {'group': group_of(rel), 'lines': count_lines(full)}
        try:
            text = open(full, encoding='utf-8', errors='replace').read()
        except OSError:
            continue
        for m in PY_IMPORT.finditer(text):
            name = m.group(1) or m.group(2)
            if name in py_modules and py_modules[name] != rel:
                edges.add((rel, py_modules[name]))

    # 确保边的目标也在节点里
    for a, b in edges:
        for n in (a, b):
            if n not in nodes:
                nodes[n] = {'group': group_of(n), 'lines': count_lines(os.path.join(root, n))}

    return nodes, edges


def build_stats(nodes, edges):
    indeg = {n: 0 for n in nodes}
    outdeg = {n: 0 for n in nodes}
    for a, b in edges:
        outdeg[a] = outdeg.get(a, 0) + 1
        indeg[b] = indeg.get(b, 0) + 1
    top_depended = sorted(nodes, key=lambda n: -indeg[n])[:15]
    god_files = sorted(nodes, key=lambda n: -nodes[n]['lines'])[:15]
    groups = {}
    for n, info in nodes.items():
        groups[info['group']] = groups.get(info['group'], 0) + 1
    return {
        'modules': len(nodes), 'edges': len(edges),
        'groups': dict(sorted(groups.items(), key=lambda x: -x[1])),
        'topDepended': [{'name': n, 'in': indeg[n], 'out': outdeg[n], 'lines': nodes[n]['lines']} for n in top_depended],
        'godFiles': [{'name': n, 'lines': nodes[n]['lines'], 'in': indeg[n], 'out': outdeg[n]} for n in god_files],
    }


def graph_json(nodes, edges):
    idx = {n: i for i, n in enumerate(sorted(nodes))}
    return {
        'nodes': [{'id': n, 'group': nodes[n]['group'], 'lines': nodes[n]['lines'],
                   'color': GROUP_COLORS.get(nodes[n]['group'], '#9a9a9a')} for n in sorted(nodes)],
        'edges': [{'s': idx[a], 't': idx[b]} for a, b in sorted(edges)],
        'stats': build_stats(nodes, edges),
    }


def render_html(data: dict) -> str:
    payload = json.dumps(data, ensure_ascii=False)
    return HTML_TEMPLATE.replace('__DATA__', payload)


HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="zh"><head><meta charset="utf-8">
<title>weflow-cli 模块依赖图谱</title>
<style>
  html,body{margin:0;height:100%;overflow:hidden;font-family:system-ui,"Microsoft YaHei",sans-serif;background:#0d1117;color:#c9d1d9}
  #c{display:block;cursor:grab}
  #side{position:fixed;top:0;right:0;width:320px;height:100%;background:#161b22ee;border-left:1px solid #30363d;
        padding:14px;box-sizing:border-box;overflow-y:auto;font-size:13px}
  #side h1{font-size:16px;margin:0 0 8px}
  #side h2{font-size:13px;margin:16px 0 6px;color:#8b949e;border-bottom:1px solid #30363d;padding-bottom:4px}
  #q{width:100%;padding:6px;box-sizing:border-box;background:#0d1117;color:#c9d1d9;border:1px solid #30363d;border-radius:6px}
  .row{display:flex;justify-content:space-between;padding:2px 0;cursor:pointer;border-radius:4px}
  .row:hover{background:#21262d}
  .row .nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:230px}
  .dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px}
  .leg{display:flex;align-items:center;padding:1px 0}
  #tip{position:fixed;pointer-events:none;background:#161b22f0;border:1px solid #30363d;border-radius:6px;
       padding:8px 10px;font-size:12px;display:none;max-width:340px;z-index:9}
  #hint{position:fixed;left:12px;bottom:10px;font-size:12px;color:#8b949e}
  .mut{color:#8b949e}
</style></head><body>
<canvas id="c"></canvas>
<div id="side">
  <h1>模块依赖图谱</h1>
  <div class="mut" id="sum"></div>
  <input id="q" placeholder="搜索模块（回车定位）">
  <h2>图例 / 分组</h2><div id="leg"></div>
  <h2>被依赖最多（核心枢纽）</h2><div id="dep"></div>
  <h2>行数最大（god-file 候选）</h2><div id="god"></div>
  <h2>选中模块</h2><div id="sel" class="mut">点击节点查看依赖</div>
</div>
<div id="tip"></div>
<div id="hint">拖拽节点 · 滚轮缩放 · 空白拖动平移 · 点击高亮邻居 · 双击复位</div>
<script>
const DATA=__DATA__;
const cv=document.getElementById('c'),ctx=cv.getContext('2d');
let W,H,DPR=Math.min(2,window.devicePixelRatio||1);
function resize(){W=innerWidth;H=innerHeight;cv.width=W*DPR;cv.height=H*DPR;cv.style.width=W+'px';cv.style.height=H+'px';}
resize();addEventListener('resize',resize);
const N=DATA.nodes,E=DATA.edges;
const adj=N.map(()=>[]);E.forEach(e=>{adj[e.s].push(e.t);adj[e.t].push(e.s);});
// 初始布局：按分组聚簇
const groups=[...new Set(N.map(n=>n.group))];
const gangle={};groups.forEach((g,i)=>gangle[g]=i/groups.length*2*Math.PI);
N.forEach((n,i)=>{const a=gangle[n.group]+(Math.random()-.5)*.9,r=180+Math.random()*220;
  n.x=Math.cos(a)*r;n.y=Math.sin(a)*r;n.vx=0;n.vy=0;
  n.r=Math.max(3,Math.min(26,Math.sqrt(n.lines)*0.55));});
let view={x:0,y:0,k:1},sel=-1,hover=-1,drag=null,pan=null;
const cx=()=>(W-320)/2, cy=()=>H/2;
// 力导向
function tick(){
  const rep=1400,spring=0.015,rest=70,center=0.002,damp=0.85;
  for(let i=0;i<N.length;i++){const a=N[i];
    for(let j=i+1;j<N.length;j++){const b=N[j];let dx=a.x-b.x,dy=a.y-b.y,d2=dx*dx+dy*dy+0.01;
      if(d2>360000)continue;const f=rep/d2,d=Math.sqrt(d2),fx=dx/d*f,fy=dy/d*f;
      a.vx+=fx;a.vy+=fy;b.vx-=fx;b.vy-=fy;}
    a.vx-=a.x*center;a.vy-=a.y*center;}
  E.forEach(e=>{const a=N[e.s],b=N[e.t];let dx=b.x-a.x,dy=b.y-a.y,d=Math.sqrt(dx*dx+dy*dy)+0.01;
    const f=(d-rest)*spring,fx=dx/d*f,fy=dy/d*f;a.vx+=fx;a.vy+=fy;b.vx-=fx;b.vy-=fy;});
  N.forEach((n,i)=>{if(drag&&drag.i===i)return;n.vx*=damp;n.vy*=damp;n.x+=n.vx;n.y+=n.vy;});
}
for(let i=0;i<300;i++)tick();
function toScreen(n){return[cx()+ (n.x+view.x)*view.k, cy()+(n.y+view.y)*view.k];}
function draw(){
  ctx.setTransform(DPR,0,0,DPR,0,0);ctx.clearRect(0,0,W,H);
  const nb=sel>=0?new Set(adj[sel]):null;
  ctx.lineWidth=Math.max(0.4,view.k*0.6);
  E.forEach(e=>{const a=N[e.s],b=N[e.t],[x1,y1]=toScreen(a),[x2,y2]=toScreen(b);
    let al=0.10;if(sel>=0){al=(e.s===sel||e.t===sel)?0.75:0.03;}
    ctx.strokeStyle=`rgba(120,140,160,${al})`;ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();});
  N.forEach((n,i)=>{const[x,y]=toScreen(n);let al=1;
    if(sel>=0&&i!==sel&&!nb.has(i))al=0.18;
    ctx.globalAlpha=al;ctx.fillStyle=n.color;ctx.beginPath();ctx.arc(x,y,n.r*view.k,0,7);ctx.fill();
    if(i===sel||i===hover){ctx.strokeStyle='#fff';ctx.lineWidth=1.5;ctx.stroke();}
    if(view.k>0.9||i===sel||i===hover||(nb&&nb.has(i))){ctx.fillStyle='#c9d1d9';ctx.font=`${Math.max(9,11*view.k)}px system-ui`;
      const label=n.id.split('/').pop().replace(/\.(ts|py)$/,'');ctx.fillText(label,x+n.r*view.k+3,y+3);}
    ctx.globalAlpha=1;});
}
function loop(){if(!drag)tick();draw();requestAnimationFrame(loop);}loop();
function pick(mx,my){let best=-1,bd=1e9;N.forEach((n,i)=>{const[x,y]=toScreen(n);const d=(mx-x)**2+(my-y)**2;
  const rr=(n.r*view.k+4)**2;if(d<rr&&d<bd){bd=d;best=i;}});return best;}
const tip=document.getElementById('tip');
cv.addEventListener('mousemove',e=>{const mx=e.clientX,my=e.clientY;
  if(pan){view.x+=(mx-pan.x)/view.k;view.y+=(my-pan.y)/view.k;pan={x:mx,y:my};return;}
  if(drag){const n=N[drag.i];n.x=(mx-cx())/view.k-view.x;n.y=(my-cy())/view.k-view.y;n.vx=n.vy=0;return;}
  hover=pick(mx,my);cv.style.cursor=hover>=0?'pointer':'grab';
  if(hover>=0){const n=N[hover];tip.style.display='block';tip.style.left=(mx+14)+'px';tip.style.top=(my+14)+'px';
    tip.innerHTML=`<b>${n.id}</b><br><span class=mut>${n.group} · ${n.lines} 行 · 依赖 ${adj[hover].length} 个邻居</span>`;}
  else tip.style.display='none';});
cv.addEventListener('mousedown',e=>{const i=pick(e.clientX,e.clientY);
  if(i>=0){drag={i};sel=i;showSel(i);}else{pan={x:e.clientX,y:e.clientY};cv.style.cursor='grabbing';}});
addEventListener('mouseup',()=>{drag=null;pan=null;cv.style.cursor='grab';});
cv.addEventListener('dblclick',()=>{view={x:0,y:0,k:1};sel=-1;document.getElementById('sel').innerHTML='点击节点查看依赖';});
cv.addEventListener('wheel',e=>{e.preventDefault();const f=e.deltaY<0?1.12:0.89;
  const mx=e.clientX,my=e.clientY;const wx=(mx-cx())/view.k-view.x,wy=(my-cy())/view.k-view.y;
  view.k=Math.max(0.15,Math.min(6,view.k*f));view.x=(mx-cx())/view.k-wx;view.y=(my-cy())/view.k-wy;},{passive:false});
function showSel(i){const n=N[i];const out=E.filter(e=>e.s===i).map(e=>N[e.t].id);const inc=E.filter(e=>e.t===i).map(e=>N[e.s].id);
  document.getElementById('sel').innerHTML=`<b>${n.id}</b><br><span class=mut>${n.lines} 行</span><br>
  <span class=mut>依赖 (${out.length})：</span>${out.map(x=>`<div class=row data-n="${x}"><span class=nm>${x}</span></div>`).join('')||'无'}
  <span class=mut>被依赖 (${inc.length})：</span>${inc.map(x=>`<div class=row data-n="${x}"><span class=nm>${x}</span></div>`).join('')||'无'}`;
  document.querySelectorAll('#sel .row').forEach(r=>r.onclick=()=>{const j=N.findIndex(x=>x.id===r.dataset.n);if(j>=0){sel=j;showSel(j);centerOn(j);}});}
function centerOn(i){const n=N[i];view.x=-n.x;view.y=-n.y;view.k=Math.max(view.k,1.4);}
// 侧栏
const S=DATA.stats;
document.getElementById('sum').textContent=`${S.modules} 个模块 · ${S.edges} 条依赖`;
document.getElementById('leg').innerHTML=Object.entries(S.groups).map(([g,c])=>
  `<div class=leg><span class=dot style="background:${(N.find(n=>n.group===g)||{}).color||'#9a9a9a'}"></span>${g} <span class=mut>&nbsp;${c}</span></div>`).join('');
document.getElementById('dep').innerHTML=S.topDepended.map(d=>
  `<div class=row data-n="${d.name}"><span class=nm>${d.name.split('/').pop()}</span><span class=mut>${d.in} 入</span></div>`).join('');
document.getElementById('god').innerHTML=S.godFiles.map(d=>
  `<div class=row data-n="${d.name}"><span class=nm>${d.name.split('/').pop()}</span><span class=mut>${d.lines} 行</span></div>`).join('');
document.querySelectorAll('#dep .row,#god .row').forEach(r=>r.onclick=()=>{const j=N.findIndex(x=>x.id===r.dataset.n);if(j>=0){sel=j;showSel(j);centerOn(j);}});
document.getElementById('q').addEventListener('keydown',e=>{if(e.key!=='Enter')return;
  const q=e.target.value.trim().toLowerCase();if(!q)return;const j=N.findIndex(x=>x.id.toLowerCase().includes(q));
  if(j>=0){sel=j;showSel(j);centerOn(j);}});
</script></body></html>
"""


def find_modules(nodes, query: str) -> list:
    """按 完整路径 > 文件名(去扩展) > 子串 匹配模块。供 Agent 精确定位。"""
    q = query.lower().replace('\\', '/')
    exact = [n for n in nodes if n.lower() == q]
    if exact:
        return exact
    base = [n for n in nodes
            if n.split('/')[-1].lower() == q
            or n.split('/')[-1].lower().rsplit('.', 1)[0] == q]
    if base:
        return base
    return [n for n in nodes if q in n.lower()]


def module_deps(nodes, edges, name: str) -> dict:
    """一个模块的直接依赖（它 import 谁）与被依赖（谁 import 它）。"""
    out = sorted(b for a, b in edges if a == name)
    inc = sorted(a for a, b in edges if b == name)
    return {'module': name, 'group': nodes[name]['group'], 'lines': nodes[name]['lines'],
            'dependsOn': out, 'dependedBy': inc}


def transitive_impact(nodes, edges, name: str) -> dict:
    """传递影响面：改这个模块，哪些模块（直接+间接）依赖它、可能受影响。

    沿反向边 BFS（b→a 表示 a 依赖 b）。这是 Agent 改代码前评估波及面的依据。
    """
    rev = {}
    for a, b in edges:
        rev.setdefault(b, []).append(a)
    seen = set()
    stack = list(rev.get(name, []))
    while stack:
        cur = stack.pop()
        if cur in seen:
            continue
        seen.add(cur)
        stack.extend(rev.get(cur, []))
    seen.discard(name)
    by_group = {}
    for n in seen:
        by_group[nodes[n]['group']] = by_group.get(nodes[n]['group'], 0) + 1
    return {'module': name, 'impactCount': len(seen),
            'directDependents': sorted(rev.get(name, [])),
            'transitiveDependents': sorted(seen),
            'byGroup': dict(sorted(by_group.items(), key=lambda x: -x[1]))}


def agent_summary(nodes, edges) -> str:
    """给 Agent 的项目结构概览（一段可读文本，便于维护时快速建立全局印象）。"""
    s = build_stats(nodes, edges)
    lines = [
        f"项目 {s['modules']} 个模块 / {s['edges']} 条 import 依赖边。",
        "分组（模块数）：" + "、".join(f"{g}({c})" for g, c in s['groups'].items()),
        "核心枢纽（被依赖最多，改动波及大）：" + "、".join(
            f"{d['name']}({d['in']} 入)" for d in s['topDepended'][:8]),
        "god-file（行数最大，拆分/改动需谨慎）：" + "、".join(
            f"{d['name']}({d['lines']} 行)" for d in s['godFiles'][:8]),
        "查某模块依赖：project-graph --deps <模块>；改前评估波及面：project-graph --impact <模块>。",
    ]
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser(description='项目模块依赖图谱（只读源码，生成交互 HTML）')
    ap.add_argument('--out', default=os.path.join(ROOT, 'output', 'project-graph.html'))
    ap.add_argument('--json', action='store_true', help='只输出图数据 JSON')
    ap.add_argument('--open', action='store_true', help='生成后打开浏览器')
    ap.add_argument('--deps', metavar='MODULE', help='查一个模块的直接依赖与被依赖（JSON，供 Agent）')
    ap.add_argument('--impact', metavar='MODULE', help='改一个模块的传递影响面：哪些模块直接/间接受影响（JSON，供 Agent 改前评估）')
    ap.add_argument('--summary', action='store_true', help='项目结构概览（一段可读文本，供 Agent 快速建立全局印象）')
    args = ap.parse_args()

    nodes, edges = collect()

    # Agent 查询入口（不写 HTML）
    if args.deps or args.impact:
        q = args.deps or args.impact
        matches = find_modules(nodes, q)
        if len(matches) != 1:
            detail = {'query': q, 'matches': matches[:20]}
            return fail(f"模块 '{q}' 匹配到 {len(matches)} 个，需唯一确定" if matches
                        else f"没有匹配 '{q}' 的模块",
                        code='MODULE_AMBIGUOUS' if matches else 'MODULE_NOT_FOUND', **detail)
        name = matches[0]
        emit(module_deps(nodes, edges, name) if args.deps else transitive_impact(nodes, edges, name))
        return 0
    if args.summary:
        print(agent_summary(nodes, edges))
        return 0

    data = graph_json(nodes, edges)
    if args.json:
        emit(data)
        return 0

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, 'w', encoding='utf-8') as f:
        f.write(render_html(data))
    s = data['stats']
    print(f"模块 {s['modules']} · 依赖 {s['edges']} · 分组 {len(s['groups'])}")
    print(f"被依赖最多：{', '.join(d['name'].split('/')[-1] + '(' + str(d['in']) + ')' for d in s['topDepended'][:5])}")
    print(f"输出：{args.out}")
    if args.open:
        import webbrowser
        webbrowser.open('file:///' + args.out.replace('\\', '/'))
    return 0


if __name__ == '__main__':
    sys.exit(main())
