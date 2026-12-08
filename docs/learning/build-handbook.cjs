const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createRequire } = require('node:module')

const packages = process.env.HANDBOOK_NODE_PACKAGES
if (!packages) throw new Error('HANDBOOK_NODE_PACKAGES is required')
const bundled = createRequire(path.join(packages, 'runtime.cjs'))
const stem = process.argv[2] || 'project-handbook-2026-11-17'
if (!/^[a-z0-9-]+$/.test(stem)) throw new Error('Invalid handbook stem')
const editionDate = process.env.HANDBOOK_EDITION_DATE || '2026 年 11 月 17 日'
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')

async function main() {
  const { marked } = await import(pathToFileURL(bundled.resolve('marked')).href)
  const source = await fs.readFile(path.join(__dirname, `${stem}.md`), 'utf8')
  const tokens = marked.lexer(source)
  const title = tokens.find(token => token.type === 'heading' && token.depth === 1)?.text || '多端即时通信系统开发实战手册'
  const chapters = tokens.filter(token => token.type === 'heading' && token.depth === 2)
  const links = [...source.matchAll(/\]\((C:\/[^)]+)\)/g)].map(match => match[1])
  for (const target of new Set(links)) await fs.access(target)
  let chapterIndex = 0
  let headingIndex = 0
  const renderer = new marked.Renderer()
  renderer.heading = function(token) {
    const id = token.depth === 2 ? `chapter-${++chapterIndex}` : `heading-${++headingIndex}`
    return `<h${token.depth} id="${id}">${this.parser.parseInline(token.tokens)}</h${token.depth}>\n`
  }
  renderer.link = function(token) {
    const target = /^[A-Za-z]:\//.test(token.href) ? pathToFileURL(token.href).href : token.href
    return `<a href="${escape(target)}">${this.parser.parseInline(token.tokens)}</a>`
  }
  const body = marked.parser(tokens, { renderer })
  const parts = body.split(/(?=<h2 id="chapter-)/)
  const sections = parts.map((part, index) => index === 0
    ? `<header class="introduction">${part}</header>`
    : `<section class="chapter" data-chapter="${index}">${part}</section>`).join('\n')
  const toc = chapters.map((chapter, index) => `<a href="#chapter-${index + 1}" data-nav="${index + 1}">${escape(chapter.text)}</a>`).join('\n')
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)}</title>
<style>
:root{color-scheme:light;--ink:#202424;--muted:#626b68;--line:#d9dfdc;--paper:#fff;--accent:#176e51;--soft:#f2f6f4}
*{box-sizing:border-box}
html{scroll-behavior:smooth;scroll-padding-top:26px}
body{margin:0;color:var(--ink);background:var(--paper);font-family:"Microsoft YaHei","PingFang SC",Arial,sans-serif;font-size:16px;line-height:1.9;letter-spacing:0;overflow-wrap:anywhere}
a{color:var(--accent);text-underline-offset:3px;overflow-wrap:anywhere}
a:focus-visible,button:focus-visible,input:focus-visible{outline:3px solid #e5af39;outline-offset:3px}
.rail{position:fixed;inset:0 auto 0 0;width:292px;background:#f7f9f8;border-right:1px solid var(--line);padding:26px 20px;overflow:auto;z-index:5}
.brand{font-size:18px;font-weight:700;line-height:1.5;margin:0 0 5px}
.edition{font-size:12px;color:var(--muted);margin:0 0 22px}
label{display:block;font-size:13px;color:var(--muted);margin-bottom:5px}
input{width:100%;min-width:0;border:1px solid #bdc9c3;border-radius:4px;padding:9px 10px;background:white;font:inherit;font-size:14px}
#status{font-size:12px;min-height:24px;color:var(--muted);margin:6px 0 14px}
nav{display:grid;gap:4px}
nav a{font-size:13px;line-height:1.6;text-decoration:none;color:#424e48;padding:7px 9px;border-left:3px solid transparent}
nav a:hover{background:#eaf0ed}
nav a[aria-current=true]{border-color:var(--accent);background:#e7f0eb;color:#124e3a}
.tools{display:flex;gap:10px;margin-top:20px}
.tools button,.tools a{font-size:13px;background:white;border:1px solid var(--line);border-radius:4px;padding:6px 10px;cursor:pointer;text-decoration:none;color:#394a42}
main{margin-left:292px;max-width:1190px;padding:52px 64px 100px}
h1,h2,h3{color:#000;line-height:1.5;font-weight:700;overflow-wrap:anywhere}
h1{font-size:32px;margin:0 0 22px}
h2{font-size:25px;margin:0 0 24px}
h3{font-size:19px;margin:28px 0 12px}
p{margin:0 0 18px}
.introduction{padding-bottom:28px}
.introduction>p:first-of-type{font-size:19px;color:#45594f;margin-bottom:28px}
.chapter{border-top:1px solid var(--line);padding:37px 0 30px}
ul,ol{padding-left:26px;margin:0 0 22px}
li{margin-bottom:8px}
li>p{margin:0}
pre{background:var(--soft);padding:20px 22px;border:1px solid #e2e8e4;border-radius:4px;overflow:auto;font-size:13px;line-height:1.75;tab-size:4;margin:20px 0 24px}
pre code{display:block;padding:0;background:none;white-space:pre-wrap;font-size:inherit}
code{font-family:Consolas,"Microsoft YaHei",monospace;font-size:.88em;background:#eef3f0;padding:2px 4px;border-radius:3px;overflow-wrap:anywhere}
table{border-collapse:collapse;width:100%;font-size:14px;margin:20px 0 26px;line-height:1.8;table-layout:fixed}
th,td{border:1px solid #d9d9d9;padding:12px 14px;vertical-align:middle;overflow-wrap:anywhere}
th{background:#eaf0ec;color:#000;text-align:left;font-weight:700}
tr:nth-child(even) td{background:#fafcfb}
td:first-child{min-width:110px}
.chapter[hidden],nav a[hidden]{display:none}
.mobile-title{display:none}
footer{color:var(--muted);font-size:13px;margin-top:30px}
@media(min-width:1450px){main{margin-left:calc(292px + (100vw - 1450px)/4)}}
@media(max-width:1050px){.rail{width:248px;padding:22px 15px}main{margin-left:248px;padding:36px 30px 70px}}
@media(max-width:760px){.rail{position:relative;width:auto;max-height:none;border-right:0;border-bottom:1px solid var(--line);padding:20px}.edition{margin-bottom:14px}nav{max-height:220px;overflow:auto}.tools{margin-top:12px}main{margin:0;padding:29px 20px 55px}h1{font-size:27px}h2{font-size:22px}h3{font-size:18px}body{font-size:15px}th,td{padding:9px;font-size:12px}td:first-child{min-width:65px}pre{padding:14px;font-size:12px}.chapter{padding:28px 0 22px}}
@media print{@page{size:A4;margin:20mm 18mm}html{scroll-behavior:auto}.rail{display:none}main{margin:0;padding:0;max-width:none}body{font-size:10.5pt;line-height:1.7}h1{font-size:23pt}h2{font-size:18pt}h3{font-size:13pt}h1,h2,h3{break-after:avoid}p,li{orphans:3;widows:3}.chapter{padding:22px 0 15px}.chapter[hidden]{display:block!important}table{font-size:9pt}thead{display:table-header-group}tr{break-inside:avoid}th,td{padding:7px 9px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:8pt;padding:12px;break-inside:auto}pre code{white-space:pre-wrap}a{color:inherit;text-decoration:none}footer{font-size:9pt}}
</style>
</head>
<body>
<aside class="rail" aria-label="文档目录">
<p class="brand">${escape(title)}</p>
<p class="edition">${escape(editionDate)} · ${chapters.length} 章</p>
<label for="search">搜索正文与章节</label>
<input id="search" type="search" placeholder="例如 IDEA、移除成员、发送消息" autocomplete="off">
<p id="status" role="status">${chapters.length} 章 · 结合实际源码与验收记录</p>
<nav aria-label="章节">${toc}</nav>
<div class="tools"><button type="button" id="print">打印文档</button><a href="${stem}.md" download>Markdown</a></div>
</aside>
<main>${sections}<footer>初见聊天系统 · 学习手册 · ${escape(editionDate)}</footer></main>
<script>
const chapters=[...document.querySelectorAll('.chapter')];
const navs=[...document.querySelectorAll('[data-nav]')];
const search=document.querySelector('#search');
search.addEventListener('input',()=>{
 const query=search.value.trim().toLocaleLowerCase();
 let count=0;
 chapters.forEach((chapter,index)=>{
  const match=!query||chapter.textContent.toLocaleLowerCase().includes(query);
  chapter.hidden=!match;navs[index].hidden=!match;if(match)count++;
 });
 document.querySelector('#status').textContent=query?count+' 章匹配，共 ${chapters.length} 章':'${chapters.length} 章 · 结合实际源码与验收记录';
});
document.querySelector('#print').addEventListener('click',()=>window.print());
navs.forEach(link=>link.addEventListener('click',()=>{navs.forEach(item=>item.removeAttribute('aria-current'));link.setAttribute('aria-current','true')}));
const observer=new IntersectionObserver(entries=>{
 const active=entries.filter(entry=>entry.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top)[0];
 if(active){navs.forEach(link=>link.removeAttribute('aria-current'));document.querySelector('[data-nav="'+active.target.dataset.chapter+'"]').setAttribute('aria-current','true')}
},{rootMargin:'0px 0px -65% 0px'});
chapters.forEach(chapter=>observer.observe(chapter));
</script>
</body>
</html>`
  const output = path.join(__dirname, `${stem}.html`)
  await fs.writeFile(output, html, 'utf8')
  console.log(JSON.stringify({ output, chapters: chapters.length, sourceCharacters: source.length, checkedTargets: new Set(links).size }))
}
main().catch(error => { console.error(error); process.exitCode = 1 })
