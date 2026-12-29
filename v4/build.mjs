import {readFileSync,writeFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('src/'+name,import.meta.url),'utf8');
const css=['base.css','v4.css','layout.css'].map(read).join('\n');
const script=['engine','core','data','workspace','views','insights','connector','layout','app'].map(n=>read(n+'.js')).join('\n');
const page=`<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="same-origin">
<meta name="theme-color" content="#17252d">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src 'none'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self' https://login.microsoftonline.com">
<title>Dataverse Studio v4 · Trace Explorer</title>
<style>${css}</style></head>
<body><a class="skip-link" href="#main-content">Skip to main content</a>
<div id="app"></div><div class="v4-announce" role="status" id="live-region"></div>
<noscript>Enable JavaScript to use Dataverse Studio.</noscript>
<script>(()=>{
'use strict';
${script}
})();</script></body></html>`;
writeFileSync(new URL('Dataverse-Studio-v4.html',import.meta.url),page);
