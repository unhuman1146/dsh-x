export const dogCSS=`
.dog-page{
  --paper:var(--dsw-alias-bg-layer-1,Canvas);--ink:var(--dsw-alias-label-primary,CanvasText);
  --dim:color-mix(in srgb,var(--ink) 66%,var(--paper));--muted:color-mix(in srgb,var(--ink) 56%,var(--paper));
  --hover:color-mix(in srgb,var(--ink) 6%,var(--paper));--thin:color-mix(in srgb,var(--ink) 11%,var(--paper));
  --line:color-mix(in srgb,var(--ink) 17%,var(--paper));--accent:color-mix(in srgb,#4f65fa 79%,var(--ink));
  --positive:color-mix(in srgb,#0ca26e 70%,var(--ink));--error:color-mix(in srgb,#e33b43 78%,var(--ink));
  display:flex;width:100%;height:100%;min-height:0;min-width:0;position:relative;overflow:hidden;
  line-height:1.55;font-size:14px;color:var(--ink);background:var(--paper);isolation:isolate;
  text-align:start;-webkit-app-region:no-drag;container-type:inline-size;container-name:dog;
}
.dog-page *{box-sizing:border-box;min-width:0}
.dog-page :where(h1,h2,h3,p,ol){margin:0}
.dog-page :where(button,input,textarea){color:inherit;font:inherit;background:none;outline-offset:2px;border:0;padding:0}
.dog-page button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:35px;min-width:35px;padding:6px;cursor:pointer;border-radius:11px;transition:background-color .15s,color .15s,transform .12s}
.dog-page button:hover:enabled,.dog-page button[aria-expanded=true],.dog-page button[aria-pressed=true]{background:var(--hover)}
.dog-page button:active:enabled{transform:scale(.97)}
.dog-page button:disabled{cursor:default;opacity:.48}
.dog-page :where(button,input,summary,a):focus-visible{outline:2px solid var(--accent)}
.dog-page :where(input,textarea,p,code){user-select:text}
.dog-page input,.dog-page textarea{caret-color:var(--accent)}
.dog-page :where(input,textarea)::placeholder{color:var(--muted)}
.dog-page svg{display:block;flex-shrink:0}
.dog-main{display:flex;flex-flow:column;flex:1;height:100%;min-height:0;overflow:hidden;container-type:inline-size;container-name:dogmain}
.dog-bar{display:flex;align-items:center;padding:10px 19px 8px 16px;min-height:62px;gap:4px;flex-shrink:0;font-size:13px}
.dog-page .dog-identity{display:flex;gap:9px;padding:4px 9px 4px 6px;min-height:42px;flex-shrink:1}
.dog-identity strong{font-size:16px;max-width:min(30cqw,210px);overflow:hidden;white-space:nowrap;text-overflow:ellipsis;letter-spacing:-.02em}
.dog-identity>svg:last-child,.dog-page .dog-back{color:var(--dim)}
.dog-actions{display:flex;align-items:center;gap:3px;margin-left:auto;flex-shrink:0}
.dog-actions>button{padding:7px 10px;color:var(--dim);position:relative;border-radius:12px}
.dog-actions>button:hover,.dog-actions>button[aria-expanded=true]{color:var(--ink)}
.dog-actions .dog-attention:after{content:"";width:7px;height:7px;border-radius:50%;background:#f39129;box-shadow:0 0 0 2px var(--paper);position:absolute;top:5px;left:23px}
.dog-empty{min-height:0;flex:1;overflow-y:auto;display:flex;flex-direction:column;align-items:center;padding:20px 22px clamp(44px,9vh,96px)}
.dog-welcome{display:flex;flex-flow:column;align-items:center;text-align:center;margin-top:auto;padding-bottom:28px;gap:7px}
.dog-page .dog-portrait{display:block;border-radius:42%;padding:0}
.dog-page .dog-portrait:hover:enabled{background:transparent;transform:translateY(-2px)}
.dog-portrait .dog-art{width:clamp(98px,19vh,153px);height:auto}
.dog-welcome h1{font-size:clamp(23px,4.3cqw,30px);font-weight:600;line-height:1.32;letter-spacing:-.03em;overflow-wrap:anywhere;margin-top:5px}
.dog-welcome p{color:var(--dim);font-size:14px;line-height:1.75}
.dog-empty .dog-foot{margin:0 auto auto;padding:0;width:100%}
.dog-quick{display:flex;gap:7px;flex-wrap:wrap;justify-content:center;margin-top:17px}
.dog-page .dog-chip{border:1px solid var(--thin);border-radius:30px;padding:7px 13px;color:var(--dim);font-size:13px}
.dog-page .dog-chip:hover{color:var(--ink)}
.dog-conversation{min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable both-edges;overflow-anchor:none}
.dog-messages,.dog-composer{width:min(100%,714px);margin:0 auto}
.dog-messages{padding:21px 25px 12px;display:flex;flex-direction:column;gap:23px;overflow-wrap:anywhere}
.dog-message{width:100%;display:flex;gap:12px;align-items:flex-start}
.dog-message>.dog-art{margin-top:0}
.dog-message>div{flex:1}
.dog-message p,.dog-message pre{margin:0;user-select:text;white-space:pre-wrap;line-height:1.78;font-size:15px;word-break:break-word}
.dog-message pre{background:var(--hover);padding:12px;border-radius:12px;font:13px/1.6 ui-monospace,Consolas,monospace;white-space:pre;overflow:auto;margin:9px 0}
.dog-message code{background:var(--hover);padding:1px 4px;border-radius:4px;user-select:text}
.dog-message small{display:block;color:var(--muted);text-align:end;margin:3px 9px 0;font-size:11px}
.dog-message.user{justify-content:flex-end;align-self:flex-end;max-width:min(85%,575px);width:fit-content}
.dog-message.user p{background:var(--hover);padding:9px 16px;border-radius:20px}
.dog-message.live p:last-child:after{display:inline-block;content:"";border-radius:50%;width:7px;height:7px;margin-left:4px;vertical-align:2px;background:currentColor;animation:dog-breathe 1s ease-in-out infinite alternate}
.dog-copy{font-size:12px;color:var(--muted);opacity:0;transition:opacity .15s}
.dog-message:hover .dog-copy,.dog-copy:focus-within{opacity:1}
.dog-copy>button{min-height:30px;min-width:30px}
.dog-more{align-self:center;color:var(--dim);font-size:13px}
.dog-foot{flex-shrink:0;width:100%;margin:0 auto;padding:8px 24px 20px;position:relative;max-width:762px}
.dog-composer{border-radius:24px;padding:14px 13px 11px 16px;border:1px solid var(--line);background:var(--paper);box-shadow:0 2px 5px #00000008,0 9px 28px #00000006;transition:border-color .17s,box-shadow .17s}
.dog-composer:focus-within{border-color:color-mix(in srgb,var(--ink) 34%,var(--paper));box-shadow:0 2px 7px #00000008,0 10px 30px #00000009}
.dog-composer textarea{display:block;resize:none;width:100%;max-height:min(27vh,180px);margin-bottom:9px;outline:none;line-height:24px;font-size:15px;min-height:39px;padding:2px 4px 0}
.dog-page .dog-composer textarea:focus-visible{outline:0}
.dog-controls{display:flex;align-items:center;gap:6px}
.dog-controls .dog-host{color:var(--dim);font-size:13px;min-height:33px;padding:5px 8px;margin-left:-4px;border-radius:18px}
.dog-controls .dog-host span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:150px}
.dog-controls .dog-host:before{width:6px;height:6px;flex-shrink:0;border-radius:50%;display:block;content:"";background:var(--muted)}
.dog-controls .dog-host[data-health=online]:before{background:#16ad77}
.dog-controls .dog-host[data-health=error]:before{background:var(--error)}
.dog-controls .dog-count{color:var(--dim);font-size:12px;font-variant-numeric:tabular-nums}
.dog-controls .dog-end{margin-left:auto;display:flex;gap:5px;align-items:center;flex-shrink:0}
.dog-page .dog-round{height:37px;width:37px;min-width:37px;min-height:37px;padding:0;border-radius:50%}
.dog-page .dog-dark,.dog-page .dog-btn.solid{color:var(--paper);background:var(--ink);border-color:transparent}
.dog-page .dog-dark:hover:enabled,.dog-page .dog-btn.solid:hover:enabled{background:color-mix(in srgb,var(--ink) 84%,var(--paper))}
.dog-page .dog-voice{border-radius:22px;padding:6px 14px;min-height:37px;font-weight:500;font-size:13px}
.dog-page .dog-up{position:absolute;left:50%;top:-44px;transform:translateX(-50%);box-shadow:0 1px 8px #0001;border:1px solid var(--line);background:var(--paper);border-radius:50%}
.dog-page .dog-up:active:enabled{transform:translateX(-50%) scale(.96)}
.dog-progress{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--dim)}
.dog-progress:before{content:"";width:7px;height:7px;display:block;border-radius:50%;background:var(--accent);animation:dog-breathe .9s ease-in-out infinite alternate}
.dog-progress[data-state=stopped]:before,.dog-progress[data-state=error]:before{animation:none;background:var(--dim)}
.dog-progress[data-state=error]:before{background:var(--error)}
.dog-progress button{font-size:inherit;padding:3px 6px;text-align:left}
.dog-progress .dog-resolution{color:var(--accent);font-weight:500}
.dog-banner,.dog-panel-info{font-size:13px;color:var(--error);padding:9px 14px;overflow-wrap:anywhere}
.dog-banner{max-width:710px;margin:0 auto 6px;display:flex;align-items:center;gap:6px}
.dog-page .dog-banner button{font-size:12px;flex-shrink:0}
.dog-call{display:flex;flex-flow:column;align-items:center;flex:1;overflow:auto;padding:12px 16px 38px;min-height:0}
.dog-call-visual{display:grid;place-items:center;position:relative;margin:auto 0 24px;height:clamp(115px,29vh,225px);aspect-ratio:1}
.dog-call-visual:before,.dog-call-visual:after{position:absolute;content:"";inset:0;border-radius:50%;background:color-mix(in srgb,#6b88ed 11%,transparent);transform:scale(calc(1 + var(--level,0) * .24));transition:transform .12s ease-out;z-index:-1}
.dog-call-visual:after{inset:8%;background:color-mix(in srgb,#739dff 16%,transparent);transform:scale(calc(1 + var(--level,0) * .17))}
.dog-call-visual .dog-art{width:76%;height:auto}
.dog-call h2{font-weight:550;letter-spacing:-.02em;font-size:21px;line-height:1.45}
.dog-call small{color:var(--dim);font-size:12px;margin:7px 0 20px}
.dog-call-caption{font-size:16px;line-height:1.65;width:min(100%,560px);text-align:center;overflow-wrap:anywhere;min-height:54px;color:var(--dim)}
.dog-call-buttons{display:flex;align-items:center;justify-content:center;gap:22px;margin-top:auto;padding-top:24px}
.dog-call-buttons button{width:54px;height:54px;border-radius:50%;background:var(--hover);border:1px solid var(--thin)}
.dog-call-buttons button[aria-pressed=true]{background:var(--ink);color:var(--paper)}
.dog-page .dog-hangup,.dog-page .dog-btn.danger{background:#d82e42;color:white;border-color:transparent}
.dog-page .dog-hangup:hover:enabled,.dog-page .dog-btn.danger:hover:enabled{background:#b12034}
.dog-page .dog-scrim{position:absolute;inset:0;background:#0004;z-index:2}
.dog-panel{width:clamp(322px,33cqw,389px);z-index:3;max-width:100%;height:100%;flex-shrink:0;display:flex;flex-direction:column;background:var(--paper);border-left:1px solid var(--thin);animation:dog-slide .19s ease-out}
.dog-panel[aria-modal=true]{position:absolute;right:0;top:0;width:min(389px,100%);box-shadow:-6px 0 25px #0000000a}
.dog-panel-heading{display:flex;flex-shrink:0;align-items:center;gap:6px;padding:14px 14px 12px 20px}
.dog-panel-heading :first-child:is(button){margin-left:-10px}
.dog-panel-heading h2{font-size:16px;font-weight:600;letter-spacing:-.02em}
.dog-panel-heading button:last-child{margin-left:auto}
.dog-panel-content{overflow:auto;padding:3px 21px 24px;flex:1;overscroll-behavior:contain;overflow-wrap:anywhere;font-size:13px}
.dog-panel-content h3{font-size:14px;margin:20px 0 10px;font-weight:600}
.dog-panel-content h3:first-child{margin-top:0}
.dog-panel-content a{display:block;margin-top:14px;text-decoration:none;color:var(--accent)}
.dog-panel-content hr{height:1px;border:none;background:var(--thin);margin:21px 0 15px}
.dog-panel-content details{margin:15px 0}
.dog-panel-content summary{cursor:pointer;color:var(--dim)}
.dog-note{font-size:13px;line-height:1.7;color:var(--dim);margin:7px 0 14px}
.dog-row,.dog-group-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dog-group-title{font-size:14px}
.dog-group-title small{margin-left:auto}
.dog-row>.dog-field{flex:1 1 100px}
.dog-row>.dog-note{margin:0}
.dog-field{display:block;margin:11px 0;font-size:13px;color:var(--dim)}
.dog-field input{width:100%;display:block;border:1px solid var(--line);padding:9px 11px;color:var(--ink);border-radius:11px;font-size:14px;margin-top:5px;background:transparent}
.dog-page .dog-btn{padding:7px 14px;border:1px solid var(--line);border-radius:18px;font-size:13px;font-weight:500;margin:5px 0}
.dog-page .dog-btn.small{padding:4px 10px;min-height:31px;font-size:12px}
.dog-page .dog-btn.negative{color:var(--error)}
.dog-confirm{margin-top:14px}
.dog-scheduled{padding:13px 0;border-top:1px solid var(--thin)}
.dog-scheduled p{margin:4px 0}
.dog-page .dog-channel{display:flex;width:100%;text-align:left;justify-content:flex-start;padding:13px 6px 13px 3px;gap:9px}
.dog-page .dog-channel-icon{flex-shrink:0;display:grid;place-items:center;width:34px;height:34px;border-radius:12px;background:var(--hover)}
.dog-channel strong,.dog-channel small{display:block;font-size:14px;font-weight:500}
.dog-channel small{font-size:12px;font-weight:400;color:var(--dim)}
.dog-channel>small{margin-left:auto;flex-shrink:0}
.dog-page .dog-good{color:var(--positive)}
.dog-channel>svg{color:var(--dim)}
.dog-qr{display:block;margin:8px auto 16px;width:216px;max-width:100%;border-radius:14px}
.dog-code{font:12px/1.65 ui-monospace,Consolas,monospace;white-space:pre-wrap;display:block;padding:10px 12px;border-radius:10px;background:var(--hover);overflow-wrap:anywhere;margin:8px 0;user-select:all}
.dog-avatars{display:flex;gap:12px;padding-bottom:4px}
.dog-avatars button{border-radius:50%;border:2px solid transparent;padding:5px}
.dog-avatars button[aria-pressed=true]{border-color:var(--accent)}
.dog-memory{padding:7px 0;display:flex;align-items:center;gap:7px;border-bottom:1px solid var(--thin);user-select:text}
.dog-memory button{margin-left:auto;color:var(--dim)}
.dog-moyuan .dog-group-title{justify-content:space-between;min-height:36px}
.dog-moyuan .dog-group-title button,.dog-moyuan small{color:var(--dim)}
.dog-moyuan .dog-group-title small{font-variant-numeric:tabular-nums;font-size:12px}
.dog-memory-modes{display:grid;grid-template-columns:repeat(3,1fr);padding:3px;border-radius:13px;background:var(--hover);margin:8px 0 10px}
.dog-page .dog-memory-modes button{color:var(--dim);border-radius:10px}
.dog-page .dog-memory-modes button[aria-pressed=true]{background:var(--paper);color:var(--ink);font-weight:600;box-shadow:0 1px 4px #0001}
.dog-memory-find{display:flex;align-items:flex-end;gap:8px;margin:3px 0 14px}
.dog-memory-find .dog-field{flex:1;font-size:0;margin:0}
.dog-memory-find .dog-btn.small{min-height:40px;margin:0;flex-shrink:0;border-radius:11px}
.dog-facts{list-style:none;padding:0;margin:0}
.dog-facts li{padding:12px 0 8px;border-top:1px solid var(--thin)}
.dog-facts li>p{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;font-size:14px;line-height:1.6;margin:0 0 3px}
.dog-facts li small{font-size:12px}
.dog-timeline{list-style:none;padding:6px 0 0 7px;margin-bottom:4px}
.dog-timeline li{position:relative;border-left:1px solid var(--line);padding:0 3px 17px 17px;color:var(--dim)}
.dog-timeline li:last-child{border-color:transparent;color:var(--ink)}
.dog-timeline li:before{position:absolute;content:"";background:var(--line);top:6px;left:-4px;width:7px;height:7px;border-radius:50%;box-shadow:0 0 0 3px var(--paper)}
.dog-timeline li:last-child:before{background:var(--accent)}
.dog-timeline time{font-variant-numeric:tabular-nums;font-size:11px;color:var(--dim);padding-right:7px}
.dog-panel .dog-request{display:block;white-space:normal;font-size:13px;border-radius:10px;text-align:left;padding:10px 9px;margin:3px 0}
.dog-panel .dog-request[aria-pressed=true]{background:var(--hover)}
.dog-panel .dog-request>small{font-size:12px}
.dog-request{padding:10px 0;border-bottom:1px solid var(--thin);display:block;width:100%;text-align:left}
.dog-request small{color:var(--dim)}
.dog-request p{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin-top:4px}
.dog-panel-info{border-top:1px solid var(--thin);padding:12px 20px}
.dog-panel-info[role=status]{color:var(--dim)}
.dog-face,.dog-eyes,.dog-tail{transform-box:fill-box;transform-origin:center}
.dog-face{animation:dog-tilt 8s ease-in-out infinite}
.dog-eyes{animation:dog-blink 5.8s linear infinite}
.dog-tail{transform-origin:12% 75%;animation:dog-wag 3.3s ease-in-out infinite}
.dog-portrait:hover .dog-tail,.dog-call-visual .dog-tail{animation-duration:1.05s}
@keyframes dog-tilt{0%,52%,84%,100%{transform:rotate(0)}63%,73%{transform:rotate(-7deg)}}
@keyframes dog-blink{0%,54%,58%,100%{transform:scaleY(1)}56%{transform:scaleY(.08)}}
@keyframes dog-wag{0%,32%,100%{transform:rotate(0)}8%,24%{transform:rotate(14deg)}16%{transform:rotate(-12deg)}}
@keyframes dog-slide{from{transform:translateX(12px);opacity:.45}}
@keyframes dog-breathe{0%{opacity:.38}100%{opacity:1}}
@container dogmain (max-width:650px){
  .dog-actions>button>span,.dog-back{display:none!important}
  .dog-actions>button{padding:7px;min-width:38px}
  .dog-bar{padding:8px 12px}
  .dog-foot{padding:8px 13px 14px}
  .dog-empty{padding-inline:15px}
  .dog-quick{gap:6px}
  .dog-page .dog-chip{padding:7px 11px;font-size:12px}
  .dog-messages{padding-inline:13px}
  .dog-copy{opacity:1}
}
@container dogmain (max-width:370px){
  .dog-identity strong{max-width:14cqw}
  .dog-identity>svg:last-child{display:none}
  .dog-actions{gap:0}
  .dog-actions>button{min-width:34px}
  .dog-page .dog-identity{gap:4px;padding:4px}
  .dog-controls .dog-host span{max-width:84px}
  .dog-welcome h1{font-size:22px}
  .dog-page .dog-chip{padding-inline:9px}
  .dog-empty{padding-inline:10px}
}
.dog-scope{display:flex;align-items:center;gap:10px;min-height:42px;cursor:pointer}
.dog-scope input{width:17px;height:17px;accent-color:var(--accent)}
.dog-session-list{max-height:230px;overflow:auto;overscroll-behavior:contain;margin-bottom:14px}
.dog-session-list button{display:flex;flex-direction:column;text-align:left;gap:4px;width:100%;padding:10px;border-radius:12px;overflow-wrap:anywhere}
.dog-session-list button:hover,.dog-session-list [aria-pressed=true]{background:color-mix(in srgb,var(--accent) 11%,transparent)}
.dog-session-list small{color:var(--dim);font-variant-numeric:tabular-nums}
.dog-session-list strong{font-weight:600}
.dog-session-list button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
@media(prefers-reduced-motion:reduce){
  .dog-page *,.dog-page :before,.dog-page :after{transition:none!important;animation:none!important}
  .dog-page .dog-call-visual:before,.dog-page .dog-call-visual:after,.dog-page .dog-portrait:hover:enabled{transform:none}
}
`
