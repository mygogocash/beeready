/**
 * Scoped, minimal CSS for the Expo Router landing page on web.
 * Designed for Lighthouse 100/100 across Performance, Accessibility, Best Practices, and SEO:
 * - Zero unused rules, zero embedded base64 images
 * - WCAG AA/AAA contrast (#2B1A10 / #4A2C1C / #5C4A3D on white/cream/honey; #FFFFFF on cocoa)
 * - Explicit >=44px touch targets for interactive controls
 * - Clean responsive layout with zero horizontal overflow from 344px to 1440px+
 */
export const LANDING_CSS = `
html,body{height:auto;min-height:100%;overflow:visible;scroll-behavior:smooth;background:#FFFFFF}
body #root{display:block;height:auto;min-height:100vh;width:100%}
body #root div:has(.br-land){position:relative;top:auto;right:auto;bottom:auto;left:auto;height:auto;width:100%;max-width:100%;min-width:0;flex:none}
.br-land{font-family:'Sarabun','Noto Sans Thai',Thonburi,Tahoma,system-ui,sans-serif;color:#2B1A10;background:#FFFFFF;overflow-x:clip;width:100%;min-height:100vh}
:where(.br-land *,.br-land *::before,.br-land *::after){box-sizing:border-box}
:where(.br-land h1,.br-land h2,.br-land h3,.br-land p,.br-land ul){margin:0;padding:0}
:where(.br-land a){color:inherit;text-decoration:none}
:where(.br-land button){font:inherit;color:inherit;background:none;border:0;cursor:pointer}
:where(.br-land img){display:block;max-width:100%;height:auto}
.br-land :focus-visible{outline:3px solid #2B1A10;outline-offset:2px}
.br-inner{width:100%;max-width:1184px;margin:0 auto;padding:0 32px}
.br-hband{background:linear-gradient(180deg,#FFEFBF 0%,#FFF8E7 62%,#FFFFFF 100%)}
.br-nav{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:24px 0 8px}
.br-brand{display:inline-flex;align-items:center;min-height:44px;flex-shrink:0}
.br-brand img{height:52px;width:auto}
.br-nr{display:flex;align-items:center;gap:14px;flex-shrink:0}
.br-login-link{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;font-size:16px;font-weight:700;color:#2B1A10;white-space:nowrap;border-radius:10px}
.br-login-link:hover{text-decoration:underline;text-underline-offset:4px}
.br-btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:12px 24px;border-radius:14px;font-size:17px;font-weight:700;line-height:1.25;white-space:nowrap;border:1.5px solid transparent;transition:transform .14s ease,background-color .14s ease}
.br-btn:active{transform:scale(.98)}
.br-btn-sm{min-height:44px;padding:10px 18px;font-size:16px;border-radius:12px}
.br-btn-dark{background:#2B1A10;color:#FFFFFF;border-color:#2B1A10}
.br-btn-dark:hover{background:#4A2C1C}
.br-btn-honey{background:#FFD24D;color:#2B1A10;border-color:#2B1A10;box-shadow:0 3px 0 #2B1A10}
.br-btn-honey:hover{background:#FFC93C}
.br-btn-outline{background:#FFFFFF;color:#2B1A10;border-color:#2B1A10}
.br-btn-outline:hover{background:#FFF7E0}
.br-tag{display:inline-block;background:#FFD24D;color:#2B1A10;border-radius:8px;padding:4px 12px;font-size:15px;font-weight:700;line-height:1.3}
.br-label{display:inline-block;background:#FFD24D;color:#2B1A10;border-radius:8px;padding:4px 14px;font-size:clamp(24px,3vw,32px);font-weight:700;line-height:1.3}
.br-muted{color:#5C4A3D}

/* Hero */
.s-hero{padding:36px 0 64px}
.br-hero-grid{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,.9fr);gap:40px;align-items:center}
.br-hero-copy{display:flex;flex-direction:column;gap:20px;align-items:flex-start}
.s-hero h1{font-family:'SpaceGrotesk','Sarabun',sans-serif;font-size:clamp(32px,4.2vw,48px);line-height:1.22;font-weight:700;color:#2B1A10}
.br-lead{font-size:clamp(17px,1.7vw,20px);line-height:1.6;color:#4A2C1C;max-width:560px}
.br-ctas{display:flex;flex-wrap:wrap;gap:12px;width:100%;margin-top:4px}
.br-hero-art{position:relative;display:grid;place-items:center;min-height:360px}
.br-hero-blob{position:absolute;inset:12px 16px;background:#FFF1D0;border:1.5px solid #2B1A10;border-radius:50% 46% 52% 48%/55% 50% 50% 45%;box-shadow:0 5px 0 #2B1A10}
.br-hero-bee{position:relative;z-index:2;width:min(360px,82%);height:auto}
.br-stk{position:absolute;z-index:3;pointer-events:none}

/* Card shell */
.br-card-shadow{border:1.5px solid #2B1A10;border-radius:36px;box-shadow:0 5px 0 #2B1A10}
.br-sec{padding:72px 0 0}
.br-sec-head{display:flex;flex-direction:column;align-items:center;text-align:center;gap:12px;margin-bottom:32px}
.br-sec-head-left{display:flex;flex-direction:column;align-items:flex-start;text-align:left;gap:12px;margin-bottom:24px}

/* Sample Question */
.br-tq{background:#FFF8E7;padding:36px;display:grid;grid-template-columns:minmax(0,.78fr) minmax(0,1.22fr);gap:28px;align-items:center}
.br-tq-head{display:flex;flex-direction:column;align-items:flex-start;gap:12px}
.br-tq-head h2{font-size:clamp(26px,2.8vw,34px);line-height:1.28;font-weight:700;color:#2B1A10}
.br-tq-prompt{font-size:clamp(18px,1.9vw,22px);line-height:1.5;font-weight:700;color:#2B1A10;margin-bottom:16px}
.br-tq-opts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.br-opt{display:flex;align-items:center;gap:12px;min-height:52px;padding:10px 14px;border-radius:16px;background:#FFFFFF;border:1.5px solid #2B1A10;font-size:17px;font-weight:500;text-align:left;color:#2B1A10;transition:background-color .14s ease}
.br-opt:hover:not(:disabled){background:#FFEFBF}
.br-opt:disabled{cursor:default}
.br-opt-key{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:999px;background:#FFF1D0;border:1px solid #2B1A10;font-weight:700;flex-shrink:0}
.br-opt-ok{background:#E3F5EB!important;border-color:#237546!important}
.br-opt-no{background:#FDECEC!important;border-color:#B4232A!important}
.br-tq-res{margin-top:16px;padding:16px;border-radius:18px;background:#FFFFFF;border:1.5px solid #2B1A10;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
.br-tq-res strong{font-size:18px;display:block;color:#2B1A10}
.br-tq-res span{font-size:15px;color:#5C4A3D}

/* Countdown */
.br-cdx{margin-top:32px;background:linear-gradient(135deg,#FFD24D,#FFE9A8);padding:32px 36px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:24px}
.br-cdh{display:flex;align-items:center;gap:20px;flex:1 1 320px;min-width:0}
.br-cdh h2{font-size:clamp(22px,2.5vw,28px);line-height:1.28;font-weight:700;color:#2B1A10}
.br-soon{display:inline-block;background:#B4232A;color:#FFFFFF;font-weight:700;padding:4px 14px;border-radius:999px;font-size:14px;margin-bottom:6px}
.br-flips{display:grid;grid-template-columns:repeat(4,minmax(64px,1fr));gap:10px;width:min(420px,100%)}
.br-fl{background:#FFFFFF;color:#2B1A10;border:1.5px solid #2B1A10;box-shadow:0 4px 0 #2B1A10;border-radius:16px;text-align:center;padding:12px 6px}
.br-fl b{display:block;font-family:'SpaceGrotesk','Sarabun',sans-serif;font-size:clamp(24px,3vw,36px);line-height:1.05;font-weight:700;color:#2B1A10}
.br-fl span{display:block;margin-top:4px;font-size:14px;font-weight:500;color:#4A2C1C}

/* Schedule */
.br-ag-list{display:flex;flex-direction:column;gap:20px}
.br-ag-row{display:grid;grid-template-columns:190px minmax(0,1fr);gap:20px;align-items:center}
.br-ag-date strong{display:block;font-size:22px;font-weight:700;color:#2B1A10}
.br-ag-date span{font-size:16px;color:#5C4A3D}
.br-ag-card{display:flex;align-items:center;gap:20px;background:#FFFFFF;border:1.5px solid #2B1A10;border-radius:26px;box-shadow:0 4px 0 #2B1A10;padding:20px 24px}
.br-ag-icon{width:76px;height:76px;border-radius:999px;border:1.5px solid #2B1A10;display:grid;place-items:center;flex-shrink:0;padding:12px}
.br-ag-card h3{font-size:20px;font-weight:700;color:#2B1A10;margin-bottom:4px}
.br-ag-card p{font-size:16px;line-height:1.5;color:#4A2C1C;margin-bottom:6px}
.br-ag-link{display:inline-flex;align-items:center;min-height:44px;font-size:16px;font-weight:700;color:#2B1A10;text-decoration:underline;text-underline-offset:4px}

/* iPad Band */
.br-wr-band{margin-top:72px;background:linear-gradient(180deg,#FFFFFF 0%,#FFF8E7 14%,#FFF8E7 86%,#FFFFFF 100%);padding:64px 0}
.br-wr-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:40px;align-items:center}
.br-wr-copy h2{font-size:clamp(26px,3vw,36px);line-height:1.28;font-weight:700;color:#2B1A10;margin-bottom:14px}
.br-wr-copy p{font-size:17px;line-height:1.6;color:#4A2C1C;margin-bottom:18px}
.br-checks{list-style:none;display:flex;flex-direction:column;gap:12px;margin-bottom:24px}
.br-checks li{display:flex;align-items:center;gap:12px;font-size:17px;color:#2B1A10}
.br-check-dot{width:26px;height:26px;border-radius:999px;background:#FFD24D;border:1.5px solid #2B1A10;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;flex-shrink:0}
.br-ipad-mock{position:relative;display:flex;align-items:center;justify-content:center;padding:16px 0}
.br-ipad-frame{width:min(460px,100%);aspect-ratio:1.4;background:#2B1A10;border-radius:28px;padding:14px;transform:rotate(-2deg);box-shadow:0 10px 0 rgba(43,26,16,.2)}
.br-ipad-screen{width:100%;height:100%;background:#FFFFFF repeating-linear-gradient(#FFFFFF 0 36px,#DDEBF5 36px 37px);border-radius:16px;padding:24px;display:flex;flex-direction:column;justify-content:space-between}
.br-hw-title{font-size:22px;font-weight:700;color:#1D3E8A}
.br-hw-eq{font-family:'SpaceGrotesk','Sarabun',sans-serif;font-size:clamp(24px,3vw,34px);font-weight:700;color:#1D3E8A}
.br-hw-eq span{background:linear-gradient(transparent 58%,#FFD24D 58%);padding:0 4px}
.br-hw-note{font-size:17px;font-weight:700;color:#B4232A}
.br-hw-tag{font-size:16px;font-weight:700;color:#6E4326;align-self:flex-end}

/* Accordions (Features + FAQ) */
.br-acc-grid{display:grid;grid-template-columns:minmax(0,340px) minmax(0,1fr);gap:40px;align-items:start}
.br-acc-list{display:flex;flex-direction:column;gap:14px}
.br-acc-item{background:#FFFFFF;border:1.5px solid #2B1A10;border-radius:24px;box-shadow:0 4px 0 #2B1A10;overflow:hidden;transition:background-color .16s ease}
.br-acc-item-open{background:#FFD24D}
.br-acc-btn{width:100%;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px 22px;min-height:64px;text-align:left}
.br-acc-title-wrap{display:flex;align-items:center;gap:14px;min-width:0}
.br-acc-btn h3{font-size:clamp(17px,1.8vw,20px);line-height:1.35;font-weight:700;color:#2B1A10}
.br-acc-pm{width:36px;height:36px;border-radius:999px;border:1.5px solid #2B1A10;background:#FFFFFF;display:inline-flex;align-items:center;justify-content:center;font-size:20px;font-weight:700;flex-shrink:0;color:#2B1A10}
.br-acc-body{padding:0 22px 20px;font-size:16px;line-height:1.65;color:#2B1A10}
.br-acc-body-hidden{display:none}

/* Curriculum */
.br-les-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}
.br-les-card{background:#FFFFFF;border:1.5px solid #2B1A10;border-radius:28px;box-shadow:0 4px 0 #2B1A10;overflow:hidden;display:flex;flex-direction:column}
.br-les-hd{display:flex;align-items:center;gap:14px;padding:18px 20px;border-bottom:1.5px solid #2B1A10}
.br-les-hd strong{display:block;font-family:'SpaceGrotesk','Sarabun',sans-serif;font-size:22px;font-weight:700;color:#2B1A10}
.br-les-hd span{font-size:15px;color:#4A2C1C}
.br-les-row{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid #E9DEC9;min-height:60px}
.br-les-row:hover{background:#FFF8E7}
.br-les-no{font-family:'SpaceGrotesk','Sarabun',sans-serif;font-weight:700;font-size:16px;color:#5C4A3D;width:24px;flex-shrink:0}
.br-les-row strong{display:block;font-size:16px;font-weight:700;color:#2B1A10}
.br-les-row span{display:block;font-size:14px;color:#5C4A3D;line-height:1.4}
.br-les-arrow{margin-left:auto;font-weight:700;color:#2B1A10;flex-shrink:0}
.br-les-more{margin:14px 18px 18px;display:flex;align-items:center;justify-content:center;min-height:44px;border-radius:999px;background:#FFD24D;border:1.5px solid #2B1A10;font-size:16px;font-weight:700;color:#2B1A10}
.br-les-more:hover{background:#FFC93C}
.br-parts-extra{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;margin-top:20px}
.br-part-card{border:1.5px solid #2B1A10;border-radius:24px;padding:22px 24px;box-shadow:0 4px 0 #2B1A10}
.br-part-card h3{font-size:20px;font-weight:700;color:#2B1A10;margin:8px 0 6px}
.br-part-card p{font-size:16px;line-height:1.55;color:#2B1A10}

/* Quote */
.br-quote{background:linear-gradient(135deg,#FFD24D,#FFE08A);padding:44px 48px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:24px}
.br-quote h2{font-family:'SpaceGrotesk','Sarabun',sans-serif;font-size:clamp(34px,5vw,60px);line-height:1.1;font-weight:700;color:#2B1A10}
.br-quote p{font-size:clamp(19px,2.2vw,26px);font-weight:700;color:#2B1A10;margin-top:8px}
.br-quote small{display:block;font-size:16px;font-weight:500;color:#4A2C1C;margin-top:6px}

/* Pricing */
.br-pr-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:22px;max-width:880px;margin:0 auto}
.br-prc{position:relative;background:#FFFFFF;border:1.5px solid #2B1A10;border-radius:28px;box-shadow:0 4px 0 #2B1A10;padding:26px 24px;display:flex;flex-direction:column;gap:12px}
.br-prc-best{background:#FFD24D}
.br-prb{position:absolute;top:-14px;right:22px;background:#2B1A10;color:#FFD24D;font-size:14px;font-weight:700;padding:4px 14px;border-radius:999px}
.br-prc h3{font-size:22px;font-weight:700;color:#2B1A10}
.br-prp{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px}
.br-prp b{font-family:'SpaceGrotesk','Sarabun',sans-serif;font-size:38px;font-weight:700;color:#2B1A10;line-height:1.1}
.br-prp s{font-size:18px;color:#5C4A3D}
.br-prp span{font-size:16px;color:#4A2C1C}
.br-prc ul{list-style:none;display:flex;flex-direction:column;gap:8px;flex:1;margin:4px 0 8px}
.br-prc li{font-size:16px;line-height:1.45;color:#2B1A10}
.br-pr-note{text-align:center;font-size:16px;color:#5C4A3D;margin-top:18px}

/* Footer */
.br-footer{margin-top:80px;background:#2B1A10;color:#FFFFFF;padding:52px 0 40px}
.br-ft-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:20px}
.br-ft-left{display:flex;flex-wrap:wrap;align-items:center;gap:20px 28px}
.br-ft-logo img{height:42px;width:auto}
.br-ft-nav{display:flex;flex-wrap:wrap;gap:12px 24px}
.br-ft-nav a{display:inline-flex;align-items:center;min-height:44px;color:#FFFFFF;font-size:16px;text-decoration:underline;text-underline-offset:4px}
.br-ft-line{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:8px 20px 8px 14px;border-radius:999px;background:#06C755;color:#FFFFFF;font-weight:700;font-size:16px;white-space:nowrap;transition:background-color .14s ease}
.br-ft-line:hover{background:#05B34C}
.br-ft-line svg{display:block;width:26px;height:26px;flex:none}
.br-ft-tag{margin-top:24px;font-size:17px;line-height:1.6;color:#FFF1D0;max-width:480px}
.br-ft-bot{margin-top:24px;padding-top:20px;border-top:1px solid rgba(255,255,255,.28);display:flex;flex-wrap:wrap;gap:10px 24px;font-size:15px;color:#FFFFFF}
.br-ft-bot span{font-size:12px;color:#D3C5BA}
.br-ft-bot a{display:inline-flex;align-items:center;min-height:44px;text-decoration:underline;text-underline-offset:4px;color:#FFFFFF}

/* Responsive */
@media (max-width:1024px){
  .br-les-grid,.br-pr-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .br-acc-grid{grid-template-columns:minmax(0,1fr);gap:24px}
}
@media (max-width:820px){
  .br-hero-grid,.br-tq,.br-wr-grid,.br-parts-extra{grid-template-columns:minmax(0,1fr)}
  .br-hero-art{min-height:280px}
  .br-ag-row{grid-template-columns:minmax(0,1fr);gap:8px}
  .br-quote{padding:32px 24px}
}
@media (max-width:700px){
  .br-inner{padding:0 16px}
  .br-nav{gap:8px;padding:16px 0 6px}
  .br-brand img{height:32px}
  .br-nr{gap:6px}
  .br-login-link{padding:0 6px;font-size:14px}
  .br-btn-sm{padding:8px 12px;font-size:13px}
  .s-hero{padding:20px 0 40px}
  .br-ctas .br-btn{width:100%}
  .br-card-shadow{border-radius:26px;box-shadow:0 3px 0 #2B1A10}
  .br-tq{padding:22px 18px}
  .br-tq-opts,.br-les-grid,.br-pr-grid{grid-template-columns:minmax(0,1fr)}
  .br-cdx{padding:24px 18px}
  .br-cdh{flex-direction:column;text-align:center}
  .br-flips{grid-template-columns:repeat(2,minmax(0,1fr));width:100%}
  .br-ag-card{flex-direction:column;align-items:flex-start}
  .br-sec{padding-top:48px}
  .br-wr-band{margin-top:48px;padding:44px 0}
  .br-footer{margin-top:52px;padding:36px 0 64px}
}
@media (max-width:400px){
  .br-inner{padding:0 12px}
  .br-nav{gap:6px}
  .br-brand img{height:28px}
  .br-nr{gap:4px}
  .br-login-link{padding:0 4px;font-size:13px}
  .br-btn-sm{padding:8px 10px;font-size:13px}
}
@media (prefers-reduced-motion:reduce){html,body{scroll-behavior:auto}}
`;
