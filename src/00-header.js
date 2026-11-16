// ==UserScript==
// @name         Notion 速记 · Quick Capture
// @name:en      Notion Quick Capture
// @namespace    https://github.com/xliking/Notion_Quick_Capture
// @homepage     https://github.com/xliking/Notion_Quick_Capture
// @supportURL   https://github.com/xliking/Notion_Quick_Capture/issues
// @version      1.1.0
// @description  网页划词一键存入 Notion（原位高亮批注、断点续读书签、同页连续追加），内置划词翻译与结合速记库的 AI 流式问答；支持 Cloudflare 免费 AI / R2 永久图床 / 临时邮箱收验证码 / 定时提醒与日报 / 多端加密云同步 / 阅后即焚短链、Linux.do 整帖归档、网页抓图及 Obsidian/飞书/企微/TG/Anki 联动转发。
// @description:en Capture web selections into Notion with persistent web highlights, reading bookmarks, CF Workers AI / R2 image host / temp mail OTP / reminders & daily digest / E2EE sync / burn-after-reading share links, RAG over Notion notes, Linux.do thread archiver, image grabber, and Obsidian/Feishu/WeCom/Telegram/Anki forwarders.
// @author       xlike
// @license      MIT
// @icon         data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='16' fill='%231f1d1a'/%3E%3Cpath d='M18 46V18h7l14 18V18h7v28h-7L25 28v18z' fill='%23fff'/%3E%3C/svg%3E
// @match        *://*/*
// @exclude      *://*.notion.so/*
// @exclude      *://notion.so/*
// @exclude      *://*.notion.com/*
// @exclude      *://notion.com/*
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_openInTab
// @grant        GM_info
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @connect      api.notion.com
// @connect      openapi.youdao.com
// @connect      api.cloudflare.com
// @connect      open.feishu.cn
// @connect      qyapi.weixin.qq.com
// @connect      api.telegram.org
// @connect      api.resend.com
// @connect      127.0.0.1
// @connect      localhost
// @connect      *
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  if (window.top !== window.self) return;
  if (window.__NQC_LOADED__) return;
  window.__NQC_LOADED__ = true;
