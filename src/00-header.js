// ==UserScript==
// @name         NCF · Notion × Cloudflare 云端工作台
// @name:en      NCF · Notion × Cloudflare Workspace
// @namespace    https://github.com/xliking/Notion_Quick_Capture
// @homepage     https://github.com/xliking/Notion_Quick_Capture
// @supportURL   https://github.com/xliking/Notion_Quick_Capture/issues
// @version      1.5.8
// @updateURL    https://raw.githubusercontent.com/xliking/Notion_Quick_Capture/main/notion-quick-capture.user.js
// @downloadURL  https://raw.githubusercontent.com/xliking/Notion_Quick_Capture/main/notion-quick-capture.user.js
// @description  NCF（Notion × Cloudflare）一体化网页知识与云端效率工作台：网页划词存入 Notion、网页任意区域框选多模态（图表转表格 / 公式转 LaTeX / Canvas 识别）、临时/永久原位高亮、断点续读书签、零配置 Cloudflare 免费 AI 流式问答与向量 RAG、R2 永久图床管理、CF 临时邮箱全自动接码填表流、全部设置加密云端持久化、Cron 多渠道定时推送与每日日报、阅后即焚短链及 Obsidian/飞书/企微/TG/Anki 联动。
// @description:en NCF (Notion × Cloudflare) all-in-one web workspace: capture to Notion, viewport region multimodal capture (chart-to-table / formula-to-LaTeX / Canvas OCR), temp/permanent web highlights, reading bookmarks, zero-config CF Free AI chat & vector RAG, R2 image host gallery, CF Temp Mail full-auto OTP fill flow, encrypted cloud settings sync, Cron multi-channel push & daily digest, burn-after-reading links, and multi-app forwarders.
// @author       xlike
// @license      MIT
// @icon         data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='16' fill='%231f1d1a'/%3E%3Ctext x='32' y='40' text-anchor='middle' font-family='-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif' font-weight='900' font-size='22' fill='%23fff'%3ENCF%3C/text%3E%3Ccircle cx='52' cy='14' r='5' fill='%23dd6848'/%3E%3C/svg%3E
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
// @grant        GM_removeValueChangeListener
// @grant        GM_openInTab
// @grant        GM_info
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @connect      api.notion.com
// @connect      openapi.youdao.com
// @connect      api.cloudflare.com
// @connect      raw.githubusercontent.com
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
