/** Every kind of element that can go wrong in a PDF. `class=f` fills 100x60 pixels, and scripts below paint some of them. */
const ELEMENTS: Record<string, string> = {
  // Images and other embedded content
  png: '<img class=f data-type=png>', jpeg: '<img class=f data-type=jpeg>', webp: '<img class=f data-type=webp>',
  svgImage: '<img class=f src="/blue.svg">', lazyImage: '<img class=f loading=lazy src="/blue.svg?lazy=PAGE">',
  picture: '<picture><source srcset="/blue.svg"><img class=f></picture>',
  inlineSvg: '<svg class=f viewBox="0 0 10 6"><path d="M0 0H10V6z" fill="#00f"/><circle cx=3 cy=4 r=1.5 fill="red"/></svg>',
  canvas: '<canvas class=f width=100 height=60></canvas>', webgl: '<canvas class="f webgl" width=100 height=60></canvas>',
  videoPoster: '<video class=f poster="/blue.svg"></video>', video: '<video class="f live" muted autoplay></video>',
  audio: '<audio controls style="width:110px;background:#00f"></audio>',
  iframe: '<iframe class=f srcdoc="<body style=\'margin:0;background:#00f;color:#fff\'>in a frame"></iframe>',
  iframeUrl: '<iframe class=f src="/blue.svg"></iframe>', object: '<object class=f data="/blue.svg" type="image/svg+xml"></object>',
  embed: '<embed class=f src="/blue.svg" type="image/svg+xml">',
  // Backgrounds and effects
  linear: '<div class=f style="background:linear-gradient(90deg,red,#00f)"></div>',
  radial: '<div class=f style="background:radial-gradient(#00f 50%,red)"></div>', conic: '<div class=f style="background:conic-gradient(red,#00f,red)"></div>',
  backgroundImage: '<div class=f style="background:url(/blue.svg)"></div>',
  border: '<div class=f style="box-sizing:border-box;border:10px dashed #00f;border-radius:20px"></div>',
  boxShadow: '<div style="width:60px;height:30px;margin:10px;background:#00f;box-shadow:4px 4px 10px #000"></div>',
  rotate: '<div style="width:50px;height:50px;margin:5px 20px;background:#00f;transform:rotate(45deg)"></div>',
  perspective: '<div class=f style="background:#00f;transform:perspective(300px) rotateY(30deg)"></div>',
  clipPath: '<div class=f style="background:#00f;clip-path:circle(40%)"></div>',
  mask: '<div class=f style="background:#00f;mask:linear-gradient(90deg,#000 50%,transparent 50%)"></div>',
  filter: '<div class=f style="background:red;filter:invert(1)"></div>', blur: '<div class=f style="background:#00f;filter:blur(3px)"></div>',
  opacity: '<div class=f style="background:#00f;opacity:.5"></div>',
  blend: '<div class=f style="background:#0ff;isolation:isolate"><div class=f style="background:#f0f;mix-blend-mode:multiply"></div></div>',
  gradientText: '<b style="font-size:26px;background:linear-gradient(red,#00f);background-clip:text;color:transparent">GRAD</b>',
  textShadow: '<b style="text-shadow:2px 2px 2px red">Shadow</b>',
  // Generated and scripted content
  pseudo: '<div class="f pseudo"></div>', shadowDom: '<x-box class=f></x-box>', onScroll: '<div class="f on-scroll"></div>',
  scrolled: '<div class=scrolled style="height:40px;overflow:auto"><div style="height:40px;background:red"></div><div style="height:80px;background:#00f"></div></div>',
  // Forms
  checkbox: '<input type=checkbox checked style="width:50px;height:50px;accent-color:#00f">',
  radio: '<input type=radio checked style="width:50px;height:50px;accent-color:#00f">',
  range: '<input type=range value=50 style="width:100px">', progress: '<progress value=.5 style="width:100px"></progress>',
  meter: '<meter value=.6 style="width:100px"></meter>', color: '<input type=color value="#0000ff" style="width:100px;height:50px">',
  input: '<input value="Typed text" style="width:90px">', scriptedInput: '<input class=scripted style="width:90px">',
  date: '<input type=date value="2026-01-31" style="width:110px">', select: '<select><option>First<option selected>Chosen</select>',
  textarea: '<textarea style="width:90px;height:40px">Area text</textarea>', button: '<button>Push me</button>',
  fieldset: '<fieldset style="margin:0;padding:2px"><legend>Legend</legend>Set</fieldset>',
  // Text
  table: '<table border=1><caption>Caption</caption><thead><tr><th>Head<th>Two<tbody><tr><td colspan=2 style="background:#00f;color:#fff">Cell</table>',
  bullets: '<ul style="margin:0"><li>Bullet<li>List</ul>', numbers: '<ol start=7 style="margin:0"><li>Seven<li>Eight</ol>',
  definitions: '<dl style="margin:0"><dt>Term<dd>Meaning</dl>', details: '<details open><summary>Summary</summary>Open body</details>',
  dialog: '<dialog open style="position:static;margin:0;padding:2px">Dialog</dialog>',
  link: '<a href="https://example.com/PAGE">A link</a>', code: '<pre style="margin:0">pre  code\n  two</pre>',
  inline: '<mark>mark</mark> <kbd>kbd</kbd> x<sup>2</sup> <s>gone</s> <b>bold</b> <i>italic</i>',
  figure: '<figure style="margin:0"><img style="width:40px;height:30px" src="/blue.svg"><figcaption>Figure</figcaption></figure>',
  rule: '<hr style="border:0;height:20px;background:#00f">', arabic: '<div dir=rtl lang=ar style="font:bold 26px Arial">مرحبا بالعالم</div>', hebrew: '<div dir=rtl>שלום עולם</div>',
  cjk: '<div>你好世界 日本語</div>', emoji: '<div style="font-size:40px">😀👩‍💻</div>', ruby: '<ruby>漢<rt>kan</rt></ruby>',
  math: '<math style="font-size:30px;font-weight:bold"><mfrac><mi>a</mi><mi>b</mi></mfrac><msqrt><mn>2</mn></msqrt></math>',
  vertical: '<div style="writing-mode:vertical-rl;height:60px">Vertical</div>',
  columns: '<div style="columns:2;width:110px;font-size:10px">First column and second column</div>',
  flex: '<div style="display:flex;gap:20px"><b>Flex</b><b>Row</b></div>', grid: '<div style="display:grid;grid-template-columns:1fr 1fr"><b>Grid</b><b>Cells</b></div>',
};

const [COLUMNS, LEFT, TOP, STEP_X, STEP_Y] = [9, 10, 70, 140, 90];
/** Where each element is on its page, in CSS pixels. */
export const BOXES: { name: string; x: number; y: number; width: number; height: number }[] = Object.keys(ELEMENTS)
  .map((name, i) => ({ name, x: LEFT + (i % COLUMNS) * STEP_X, y: TOP + Math.floor(i / COLUMNS) * STEP_Y, width: 120, height: 80 }));

/** Words that must be in the text of every page. */
export const WORDS: string[] = [
  'in a frame', 'GRAD', 'Shadow', 'Before', 'Shadow root', 'Typed text', 'Set by script', 'Chosen', 'Area text', 'Push me', 'Legend',
  'Caption', 'Head', 'Cell', 'Bullet', '7. Seven', 'Meaning', 'Open body', 'Dialog', 'A link', 'two', 'bold', 'italic', 'Figure', 'שלום',
  '你好世界', '😀', 'kan', 'Vertical', 'column', 'Flex', 'Cells',
];

/** A document of `pages` sheets, each with every element. */
export function allElements(pages: number): string {
  const page = (n: number): string => `<section><h1>Page ${n} of ${pages}</h1>${BOXES.map(({ name, x, y, width, height }) => {
    // Chromium keeps only 16 WebGL canvases alive, and streams are costly. The other pages get the same colour without them.
    const html = n % 10 !== 1 && (name === 'webgl' || name === 'video') ? '<div class=f style="background:#00f"></div>' : ELEMENTS[name]!;
    return `<div class=box style="left:${x}px;top:${y}px;width:${width}px;height:${height}px">${html.replaceAll('PAGE', String(n))}</div>`;
  }).join('')}</section>`;
  return `<!doctype html><meta charset=utf-8><title>(/Type /Pages /Count 7) All elements</title><style>
    body{margin:0;font:14px Arial,sans-serif} section{position:relative;height:850px;break-after:page} h1{margin:0;padding:10px}
    .box{position:absolute;overflow:hidden} .f{display:block;width:100px;height:60px;border:0;object-fit:fill}
    .pseudo::before{content:'Before';display:block;height:60px;background:#00f;color:#fff}</style>
    ${Array.from({ length: pages }, (_, i) => page(i + 1)).join('')}<script>
    const each=(selector,run)=>document.querySelectorAll(selector).forEach(run);
    const paint=(canvas)=>{canvas.width=100;canvas.height=60;const c=canvas.getContext('2d');c.fillStyle='#00f';c.fillRect(0,0,100,60);return c};
    const source=document.createElement('canvas'),context=paint(source);
    each('[data-type]',(i)=>i.src=source.toDataURL('image/'+i.dataset.type));
    each('canvas:not(.webgl)',paint);
    each('.webgl',(c)=>{const gl=c.getContext('webgl');if(!gl)return c.replaceWith(Object.assign(paint(source).canvas.cloneNode(),{className:'f'}));gl.clearColor(0,0,1,1);gl.clear(gl.COLOR_BUFFER_BIT)});
    const stream=source.captureStream(10);setInterval(()=>context.fillRect(0,0,100,60),50);each('.live',(v)=>v.srcObject=stream);
    each('.scripted',(i)=>i.value='Set by script');each('.scrolled',(d)=>d.scrollTop=60);
    customElements.define('x-box',class extends HTMLElement{connectedCallback(){this.attachShadow({mode:'open'}).innerHTML='<div style="height:60px;background:#00f;color:#fff">Shadow root</div>'}});
    const seen=new IntersectionObserver((all)=>all.forEach((e)=>{if(e.isIntersecting)e.target.style.background='#00f'}));each('.on-scroll',(d)=>seen.observe(d));
    </script>`;
}
