/**
 * Dual Todo Analytics & Dashboard Generator Script
 * Reads Firestore data, computes statistical metrics, and generates a standalone static dashboard.
 *
 * Usage:
 *   cd dual-todo && node --env-file=.env scripts/export-insights.mjs
 */

import { initializeApp } from 'firebase/app';
import { getFirestore, collection, getDocs } from 'firebase/firestore';
import fs from 'fs';
import path from 'path';

const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN || process.env.FIREBASE_AUTH_DOMAIN,
  projectId: process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET || process.env.FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || process.env.FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.VITE_FIREBASE_APP_ID || process.env.FIREBASE_APP_ID,
};

if (!firebaseConfig.projectId) {
  console.error('Error: Firebase credentials missing in environment.');
  process.exit(1);
}

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

async function run() {
  console.log('Fetching Firestore todos collection...');
  const snapshot = await getDocs(collection(db, 'todos'));
  const todos = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  console.log(`Fetched ${todos.length} cards.`);

  // 1. Compute Analytics
  let totalTasks = 0;
  let completedTasks = 0;
  let mostCompleted = 0;
  let fernCompleted = 0;
  let unknownCompleted = 0;

  const cardAssignees = { most: 0, fern: 0, both: 0 };
  const dailyCards = [];
  const topicCards = [];
  const dateCardRegex = /^\d{2}\/\d{2}\/\d{2}$/;

  const dailyActivity = {};
  const completedByHour = { most: Array(24).fill(0), fern: Array(24).fill(0) };
  const completedByDow = { most: Array(7).fill(0), fern: Array(7).fill(0) };
  const heatmapMatrix = Array.from({ length: 7 }, () => Array(24).fill(0));
  const monthlyStats = {};
  const habitFreq = {};
  const tagStats = {};
  const pendingBacklog = [];

  const cardTypeStats = {
    daily: { cards: 0, total: 0, done: 0 },
    topic: { cards: 0, total: 0, done: 0 },
  };
  let archivedCardsCount = 0;

  const reminderStats = {
    exactTotal: 0,
    exactDone: 0,
    advanceTotal: 0,
    advanceDone: 0,
    untimedTotal: 0,
    untimedDone: 0,
  };

  const hashtagRegex = /#([\p{L}\p{M}\p{N}_-]+)/gu;
  const advanceReminderRegex = /!!\d{1,2}[.:]\d{2}/;
  const exactReminderRegex = /(?:^|[^!])!\d{1,2}[.:]\d{2}/;

  let earliestTime = null;
  let latestTime = null;

  for (const card of todos) {
    if (card.isArchived) archivedCardsCount++;
    const assignee = card.assignee || 'both';
    cardAssignees[assignee] = (cardAssignees[assignee] || 0) + 1;

    if (card.createdAt) {
      if (!earliestTime || card.createdAt < earliestTime) earliestTime = card.createdAt;
      if (!latestTime || card.createdAt > latestTime) latestTime = card.createdAt;
    }

    const items = card.items || [];
    totalTasks += items.length;
    let cardDoneCount = 0;
    const isDailyCard = dateCardRegex.test(card.title?.trim() || '');
    const cardBucket = isDailyCard ? cardTypeStats.daily : cardTypeStats.topic;
    cardBucket.cards++;
    cardBucket.total += items.length;

    const cardTags = new Set(
      (card.title?.match(hashtagRegex) || []).map(t => t.toLowerCase())
    );

    const monthKey = card.createdAt?.slice(0, 7) || 'unknown';
    if (!monthlyStats[monthKey]) {
      monthlyStats[monthKey] = { total: 0, completed: 0, most: 0, fern: 0 };
    }
    monthlyStats[monthKey].total += items.length;

    for (const item of items) {
      // Clean text for recurring habits
      const cleanText = item.text?.replace(/!{1,2}\d{1,2}[.:]\d{2}/g, '').trim();
      if (cleanText) habitFreq[cleanText] = (habitFreq[cleanText] || 0) + 1;

      // Reminder classification
      const itemText = item.text || '';
      const hasAdvance = advanceReminderRegex.test(itemText);
      const hasExact = !hasAdvance && exactReminderRegex.test(itemText);
      if (hasAdvance) {
        reminderStats.advanceTotal++;
        if (item.isDone) reminderStats.advanceDone++;
      } else if (hasExact) {
        reminderStats.exactTotal++;
        if (item.isDone) reminderStats.exactDone++;
      } else {
        reminderStats.untimedTotal++;
        if (item.isDone) reminderStats.untimedDone++;
      }

      // Tag aggregation (item-level + card-level tags)
      const itemTags = new Set([
        ...cardTags,
        ...(itemText.match(hashtagRegex) || []).map(t => t.toLowerCase()),
      ]);
      for (const tag of itemTags) {
        if (!tagStats[tag]) {
          tagStats[tag] = { tag, total: 0, done: 0, most: 0, fern: 0 };
        }
        tagStats[tag].total++;
        if (item.isDone) {
          tagStats[tag].done++;
          if (item.completedBy === 'most') tagStats[tag].most++;
          else if (item.completedBy === 'fern') tagStats[tag].fern++;
        }
      }

      if (item.isDone) {
        completedTasks++;
        cardDoneCount++;
        cardBucket.done++;
        monthlyStats[monthKey].completed++;

        const by = item.completedBy === 'most' ? 'most' : item.completedBy === 'fern' ? 'fern' : 'unknown';
        if (by === 'most') {
          mostCompleted++;
          monthlyStats[monthKey].most++;
        } else if (by === 'fern') {
          fernCompleted++;
          monthlyStats[monthKey].fern++;
        } else {
          unknownCompleted++;
        }

        const dateObj = new Date(item.completedAt || card.updatedAt || card.createdAt);
        const bkk = new Date(dateObj.toLocaleString('en-US', { timeZone: 'Asia/Bangkok' }));
        const y = bkk.getFullYear();
        const m = String(bkk.getMonth() + 1).padStart(2, '0');
        const d = String(bkk.getDate()).padStart(2, '0');
        const dateKey = `${y}-${m}-${d}`;

        if (!dailyActivity[dateKey]) dailyActivity[dateKey] = { most: 0, fern: 0, total: 0 };
        if (by === 'fern') dailyActivity[dateKey].fern++;
        else dailyActivity[dateKey].most++;
        dailyActivity[dateKey].total++;

        const hr = bkk.getHours();
        const dow = bkk.getDay();
        heatmapMatrix[dow][hr]++;

        if (by === 'most' || by === 'fern') {
          completedByHour[by][hr]++;
          completedByDow[by][dow]++;
        }
      } else {
        const createdDate = new Date(card.createdAt || Date.now());
        const daysPending = Math.max(1, Math.round((Date.now() - createdDate.getTime()) / (1000 * 60 * 60 * 24)));
        pendingBacklog.push({
          text: item.text,
          cardTitle: card.title,
          assignee: card.assignee || 'both',
          createdAt: card.createdAt?.slice(0, 10),
          daysPending,
          isArchived: !!card.isArchived,
        });
      }
    }

    const cardInfo = {
      title: card.title,
      assignee: card.assignee,
      total: items.length,
      done: cardDoneCount,
      rate: items.length > 0 ? Math.round((cardDoneCount / items.length) * 100) : 0,
      createdAt: card.createdAt?.slice(0, 10),
      isArchived: !!card.isArchived,
    };

    if (isDailyCard) dailyCards.push(cardInfo);
    else topicCards.push(cardInfo);
  }

  topicCards.sort((a, b) => b.total - a.total);
  pendingBacklog.sort((a, b) => b.daysPending - a.daysPending);

  const timelineLabels = Object.keys(dailyActivity).sort();
  const mostDaily = timelineLabels.map(d => dailyActivity[d].most);
  const fernDaily = timelineLabels.map(d => dailyActivity[d].fern);

  let cumulative = 0;
  const cumulativeData = timelineLabels.map(d => {
    cumulative += dailyActivity[d].total;
    return cumulative;
  });

  const topHabits = Object.entries(habitFreq).sort((a, b) => b[1] - a[1]).slice(0, 16);

  const topDays = Object.entries(dailyActivity)
    .map(([date, counts]) => ({ date, ...counts }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  const completionRate = totalTasks > 0 ? (completedTasks / totalTasks * 100).toFixed(1) : '0.0';
  const activeDaysCount = timelineLabels.length;
  const avgTasksPerDay = activeDaysCount > 0 ? (completedTasks / activeDaysCount).toFixed(1) : '0.0';

  // Compute consecutive active day streaks (Bangkok YYYY-MM-DD)
  let longestStreak = 0;
  let runningStreak = 0;
  let prevDayMs = null;
  for (const dateStr of timelineLabels) {
    const dayMs = new Date(`${dateStr}T00:00:00Z`).getTime();
    if (prevDayMs !== null && Math.round((dayMs - prevDayMs) / 86400000) === 1) {
      runningStreak++;
    } else {
      runningStreak = 1;
    }
    if (runningStreak > longestStreak) longestStreak = runningStreak;
    prevDayMs = dayMs;
  }

  let currentStreak = 0;
  if (timelineLabels.length > 0) {
    const nowBkk = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Bangkok' }));
    const todayStr = `${nowBkk.getFullYear()}-${String(nowBkk.getMonth() + 1).padStart(2, '0')}-${String(nowBkk.getDate()).padStart(2, '0')}`;
    const yestBkk = new Date(nowBkk.getTime() - 86400000);
    const yestStr = `${yestBkk.getFullYear()}-${String(yestBkk.getMonth() + 1).padStart(2, '0')}-${String(yestBkk.getDate()).padStart(2, '0')}`;
    const lastActive = timelineLabels[timelineLabels.length - 1];
    if (lastActive === todayStr || lastActive === yestStr) {
      currentStreak = 1;
      for (let i = timelineLabels.length - 2; i >= 0; i--) {
        const curMs = new Date(`${timelineLabels[i + 1]}T00:00:00Z`).getTime();
        const prevMs = new Date(`${timelineLabels[i]}T00:00:00Z`).getTime();
        if (Math.round((curMs - prevMs) / 86400000) === 1) currentStreak++;
        else break;
      }
    }
  }

  const topTags = Object.values(tagStats)
    .map(t => ({
      ...t,
      pending: t.total - t.done,
      rate: t.total > 0 ? Math.round((t.done / t.total) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 12);

  // Dynamic Discoveries
  const dowNames = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
  const dowTotals = Array.from({ length: 7 }, (_, i) => completedByDow.most[i] + completedByDow.fern[i]);
  const bestDowIdx = dowTotals.indexOf(Math.max(...dowTotals));

  const mostPeakHr = completedByHour.most.indexOf(Math.max(...completedByHour.most));
  const fernPeakHr = completedByHour.fern.indexOf(Math.max(...completedByHour.fern));

  const dailyRate = cardTypeStats.daily.total > 0
    ? ((cardTypeStats.daily.done / cardTypeStats.daily.total) * 100).toFixed(1)
    : '0.0';
  const topicRate = cardTypeStats.topic.total > 0
    ? ((cardTypeStats.topic.done / cardTypeStats.topic.total) * 100).toFixed(1)
    : '0.0';

  const timedTotal = reminderStats.exactTotal + reminderStats.advanceTotal;
  const timedDone = reminderStats.exactDone + reminderStats.advanceDone;
  const timedRate = timedTotal > 0 ? ((timedDone / timedTotal) * 100).toFixed(1) : '0.0';
  const untimedRate = reminderStats.untimedTotal > 0
    ? ((reminderStats.untimedDone / reminderStats.untimedTotal) * 100).toFixed(1)
    : '0.0';

  console.log('=== ANALYTICS SUMMARY ===');
  console.log(`Cards: ${todos.length} | Tasks: ${totalTasks} | Done: ${completedTasks} (${completionRate}%)`);
  console.log(`Most: ${mostCompleted} | Fern: ${fernCompleted} | Active Days: ${activeDaysCount} | Longest Streak: ${longestStreak}d`);

  // 2. Generate Dashboard HTML
  const html = generateHtml({
    totalCards: todos.length,
    archivedCardsCount,
    totalTasks,
    completedTasks,
    completionRate,
    mostCompleted,
    fernCompleted,
    activeDaysCount,
    avgTasksPerDay,
    longestStreak,
    currentStreak,
    pendingCount: totalTasks - completedTasks,
    cardAssignees,
    cardTypeStats: {
      daily: { ...cardTypeStats.daily, rate: dailyRate },
      topic: { ...cardTypeStats.topic, rate: topicRate },
    },
    reminderStats: {
      ...reminderStats,
      timedTotal,
      timedDone,
      timedRate,
      untimedRate,
    },
    topTags,
    heatmapMatrix,
    monthlyStats,
    timelineLabels,
    mostDaily,
    fernDaily,
    cumulativeData,
    completedByHour,
    completedByDow,
    topHabits,
    topDays,
    topicCards,
    longestPending: pendingBacklog.filter(p => !p.isArchived).slice(0, 25),
    discoveries: {
      bestDowName: dowNames[bestDowIdx],
      bestDowMost: completedByDow.most[bestDowIdx],
      bestDowFern: completedByDow.fern[bestDowIdx],
      mostPeakHr: String(mostPeakHr).padStart(2, '0') + ':00',
      mostPeakCount: completedByHour.most[mostPeakHr],
      fernPeakHr: String(fernPeakHr).padStart(2, '0') + ':00',
      fernPeakCount: completedByHour.fern[fernPeakHr],
      dailyRate,
      topicRate,
      timedRate,
      untimedRate,
    },
  });

  const publicPath = path.resolve('public/dashboard.html');
  const rootPath = path.resolve('../dashboard.html');
  fs.writeFileSync(publicPath, html, 'utf-8');
  if (fs.existsSync(path.dirname(rootPath))) {
    fs.writeFileSync(rootPath, html, 'utf-8');
  }
  console.log(`Updated dashboard at ${publicPath}`);
  process.exit(0);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function generateHtml(d) {
  return `<!DOCTYPE html>
<html lang="th" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Dual Todo — สรุปข้อมูลเชิงลึก & แดชบอร์ดวิเคราะห์ (Analytics Dashboard)</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Prompt:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&display=swap" rel="stylesheet">
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js"></script>
  <style>
    :root {
      --bg: #f8fafc;
      --card-bg: #ffffff;
      --card-border: #e2e8f0;
      --text: #0f172a;
      --text-secondary: #475569;
      --muted: #64748b;
      --accent: #2563eb;
      --accent-subtle: #eff6ff;
      --most-color: #2563eb;
      --most-subtle: #dbeafe;
      --fern-color: #db2777;
      --fern-subtle: #fce7f3;
      --green: #059669;
      --green-subtle: #d1fae5;
      --yellow: #d97706;
      --yellow-subtle: #fef3c7;
      --shadow-sm: 0 1px 2px 0 rgba(0, 0, 0, 0.05);
      --radius-md: 12px;
      --radius-lg: 16px;
      --font-main: 'Prompt', 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      --font-mono: 'JetBrains Mono', monospace;
    }
    [data-theme="dark"] {
      --bg: #0b1120;
      --card-bg: #151e32;
      --card-border: #243049;
      --text: #f1f5f9;
      --text-secondary: #cbd5e1;
      --muted: #8e9db3;
      --accent: #38bdf8;
      --accent-subtle: rgba(56, 189, 248, 0.12);
      --most-color: #60a5fa;
      --most-subtle: rgba(96, 165, 250, 0.15);
      --fern-color: #f472b6;
      --fern-subtle: rgba(244, 114, 182, 0.15);
      --green: #34d399;
      --green-subtle: rgba(52, 211, 153, 0.15);
      --yellow: #fbbf24;
      --yellow-subtle: rgba(251, 191, 36, 0.15);
      --shadow-sm: 0 1px 2px 0 rgba(0, 0, 0, 0.3);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-main);
      line-height: 1.6;
      padding: 24px 20px 48px;
      transition: background 0.2s, color 0.2s;
    }
    .container { max-width: 1280px; margin: 0 auto; }
    .app-header {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: var(--radius-lg);
      padding: 20px 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;
      box-shadow: var(--shadow-sm);
      margin-bottom: 24px;
    }
    .brand-title {
      font-size: 1.5rem;
      font-weight: 700;
      letter-spacing: -0.02em;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .brand-badge {
      font-size: 0.75rem;
      font-weight: 600;
      background: var(--accent-subtle);
      color: var(--accent);
      padding: 3px 10px;
      border-radius: 9999px;
    }
    .subtitle { font-size: 0.88rem; color: var(--muted); margin-top: 4px; }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 16px;
      font-size: 0.88rem;
      font-weight: 600;
      border-radius: var(--radius-md);
      border: 1px solid var(--card-border);
      background: var(--card-bg);
      color: var(--text);
      cursor: pointer;
      text-decoration: none;
      transition: all 0.15s ease;
      box-shadow: var(--shadow-sm);
    }
    .btn:hover { background: var(--accent-subtle); border-color: var(--accent); color: var(--accent); }
    .kpi-row {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
      gap: 16px;
      margin-bottom: 28px;
    }
    .kpi-card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: var(--radius-lg);
      padding: 20px;
      box-shadow: var(--shadow-sm);
      position: relative;
      overflow: hidden;
    }
    .kpi-card::before {
      content: '';
      position: absolute;
      top: 0; left: 0; right: 0; height: 4px;
      background: var(--accent);
    }
    .kpi-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
    .kpi-title { font-size: 0.82rem; font-weight: 600; text-transform: uppercase; color: var(--muted); }
    .kpi-value { font-size: 2.1rem; font-weight: 700; line-height: 1.1; margin-bottom: 6px; font-family: 'Inter', sans-serif; }
    .kpi-desc { font-size: 0.8rem; color: var(--muted); }
    .tabs-bar {
      display: flex; gap: 8px; overflow-x: auto; padding-bottom: 4px; margin-bottom: 24px;
      border-bottom: 1px solid var(--card-border);
    }
    .tab-btn {
      padding: 10px 18px; font-size: 0.92rem; font-weight: 600; border: none; background: none;
      color: var(--muted); cursor: pointer; border-radius: var(--radius-md) var(--radius-md) 0 0;
      white-space: nowrap; transition: color 0.15s;
    }
    .tab-btn:hover { color: var(--text); }
    .tab-btn.active {
      color: var(--accent); background: var(--card-bg);
      border: 1px solid var(--card-border); border-bottom-color: var(--card-bg); margin-bottom: -1px;
    }
    .tab-pane { display: none; }
    .tab-pane.active { display: block; }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 24px; }
    @media (max-width: 900px) { .grid-2 { grid-template-columns: 1fr; } }
    .grid-wide-side { display: grid; grid-template-columns: 1.8fr 1fr; gap: 24px; margin-bottom: 24px; }
    @media (max-width: 1024px) { .grid-wide-side { grid-template-columns: 1fr; } }
    .card {
      background: var(--card-bg); border: 1px solid var(--card-border); border-radius: var(--radius-lg);
      padding: 24px; box-shadow: var(--shadow-sm); margin-bottom: 24px;
    }
    .card-title { font-size: 1.1rem; font-weight: 700; display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
    .card-desc { font-size: 0.85rem; color: var(--muted); margin-bottom: 20px; }
    .chart-box { position: relative; height: 300px; width: 100%; }
    .insight-item {
      display: flex; gap: 16px; padding: 18px 20px; border-radius: var(--radius-md);
      background: var(--bg); border: 1px solid var(--card-border); margin-bottom: 14px;
    }
    .insight-icon {
      font-size: 1.5rem; background: var(--card-bg); width: 44px; height: 44px;
      display: flex; align-items: center; justify-content: center; border-radius: 12px;
      box-shadow: var(--shadow-sm); flex-shrink: 0;
    }
    .insight-content h4 { font-size: 1rem; font-weight: 700; margin-bottom: 4px; }
    .insight-content p { font-size: 0.9rem; color: var(--text-secondary); line-height: 1.55; }
    .table-responsive { overflow-x: auto; border-radius: var(--radius-md); border: 1px solid var(--card-border); }
    table { width: 100%; border-collapse: collapse; font-size: 0.9rem; text-align: left; }
    th {
      background: var(--bg); color: var(--muted); font-weight: 600; font-size: 0.8rem;
      text-transform: uppercase; letter-spacing: 0.05em; padding: 12px 18px; border-bottom: 1px solid var(--card-border);
    }
    td { padding: 14px 18px; border-bottom: 1px solid var(--card-border); color: var(--text); }
    tr:last-child td { border-bottom: none; }
    tbody tr:hover { background: var(--accent-subtle); }
    .pill {
      font-size: 0.75rem; font-weight: 600; padding: 4px 10px; border-radius: 9999px;
      display: inline-flex; align-items: center; gap: 5px;
    }
    .pill-most { background: var(--most-subtle); color: var(--most-color); }
    .pill-fern { background: var(--fern-subtle); color: var(--fern-color); }
    .pill-both { background: var(--green-subtle); color: var(--green); }
    .pill-yellow { background: var(--yellow-subtle); color: var(--yellow); }
    .progress-bar { background: var(--bg); border-radius: 9999px; height: 7px; overflow: hidden; width: 100px; border: 1px solid var(--card-border); }
    .progress-fill { height: 100%; border-radius: 9999px; }
    .habits-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
    .habit-card {
      background: var(--bg); border: 1px solid var(--card-border); border-radius: var(--radius-md);
      padding: 12px 16px; display: flex; justify-content: space-between; align-items: center; font-weight: 500; font-size: 0.92rem;
    }
    .habit-count { background: var(--accent); color: #ffffff; font-size: 0.75rem; font-weight: 700; padding: 2px 8px; border-radius: 9999px; }
    .search-input {
      width: 100%; max-width: 320px; padding: 8px 14px; font-size: 0.88rem;
      border: 1px solid var(--card-border); border-radius: var(--radius-md);
      background: var(--bg); color: var(--text); outline: none; font-family: inherit; margin-bottom: 16px;
    }
    .mini-stat-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; margin-bottom: 24px;
    }
    .mini-stat {
      background: var(--bg); border: 1px solid var(--card-border); border-radius: var(--radius-md); padding: 16px 18px;
    }
    .mini-stat-label { font-size: 0.8rem; font-weight: 600; color: var(--muted); text-transform: uppercase; margin-bottom: 6px; }
    .mini-stat-val { font-size: 1.5rem; font-weight: 700; font-family: 'Inter', sans-serif; }
    .mini-stat-sub { font-size: 0.82rem; color: var(--text-secondary); margin-top: 4px; }
    .heatmap-wrap { overflow-x: auto; padding-bottom: 6px; }
    .heatmap-grid {
      display: grid; grid-template-columns: 64px repeat(24, minmax(22px, 1fr)); gap: 4px; min-width: 680px; align-items: center;
    }
    .heatmap-hour { font-size: 0.7rem; color: var(--muted); text-align: center; font-family: var(--font-mono); }
    .heatmap-day { font-size: 0.78rem; font-weight: 600; color: var(--text-secondary); padding-right: 6px; text-align: right; }
    .heatmap-cell {
      height: 26px; border-radius: 5px; display: flex; align-items: center; justify-content: center;
      font-size: 0.68rem; font-family: var(--font-mono); font-weight: 600; border: 1px solid rgba(148, 163, 184, 0.18);
    }
    .filter-pills { display: flex; gap: 8px; flex-wrap: wrap; }
    .filter-pill {
      padding: 6px 12px; font-size: 0.8rem; font-weight: 600; border-radius: 9999px;
      border: 1px solid var(--card-border); background: var(--bg); color: var(--text-secondary); cursor: pointer;
    }
    .filter-pill.active { background: var(--accent); color: #ffffff; border-color: var(--accent); }
    footer { text-align: center; margin-top: 40px; color: var(--muted); font-size: 0.85rem; }
  </style>
</head>
<body>
  <div class="container">
    <header class="app-header">
      <div>
        <div class="brand-title">
          <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <rect x="8" y="3" width="21" height="21" fill="#FF4D6D" stroke="currentColor" stroke-width="2.5"/>
            <rect x="3" y="8" width="21" height="21" fill="#06B6D4" stroke="currentColor" stroke-width="2.5"/>
            <rect x="19" y="8" width="5" height="5" fill="#FACC15" stroke="currentColor" stroke-width="2"/>
            <path d="M8.5 18.5L12 22L18.5 15" stroke="#FFFFFF" stroke-width="3" stroke-linecap="square"/>
          </svg>
          <span>Dual Todo Analytics</span>
          <span class="brand-badge">Live Firestore Snapshot</span>
        </div>
        <p class="subtitle">วิเคราะห์ข้อมูลทั้งหมด ${d.totalCards} การ์ด (${d.archivedCardsCount} การ์ดที่ Archive) • ${d.activeDaysCount} วันที่มีงานสำเร็จ</p>
      </div>
      <div class="nav-buttons">
        <a href="/" class="btn">← กลับไปที่แอป (Back to App)</a>
        <button class="btn" id="themeBtn">🌓 เปลี่ยนธีม (Theme)</button>
      </div>
    </header>

    <div class="kpi-row">
      <div class="kpi-card" style="--accent: #2563eb;">
        <div class="kpi-header"><span class="kpi-title">งานทั้งหมด</span><span>📝</span></div>
        <div class="kpi-value">${d.totalTasks}</div>
        <div class="kpi-desc">จากการ์ด ${d.totalCards} ใบ (เฉลี่ย ${d.avgTasksPerDay} งาน/วัน Active)</div>
      </div>
      <div class="kpi-card" style="--accent: #059669;">
        <div class="kpi-header"><span class="kpi-title">เคลียร์สำเร็จ</span><span>✅</span></div>
        <div class="kpi-value" style="color: var(--green);">${d.completedTasks}</div>
        <div class="kpi-desc"><span style="font-weight: 700; color: var(--green);">${d.completionRate}%</span> ของงานทั้งหมด</div>
      </div>
      <div class="kpi-card" style="--accent: #3b82f6;">
        <div class="kpi-header"><span class="kpi-title">Most เคลียร์</span><span>👨🏻‍💻</span></div>
        <div class="kpi-value" style="color: var(--most-color);">${d.mostCompleted}</div>
        <div class="kpi-desc">คิดเป็น ${d.completedTasks > 0 ? ((d.mostCompleted / d.completedTasks) * 100).toFixed(1) : '0.0'}% ของงานที่เสร็จ</div>
      </div>
      <div class="kpi-card" style="--accent: #db2777;">
        <div class="kpi-header"><span class="kpi-title">Fern เคลียร์</span><span>👩🏻‍💻</span></div>
        <div class="kpi-value" style="color: var(--fern-color);">${d.fernCompleted}</div>
        <div class="kpi-desc">คิดเป็น ${d.completedTasks > 0 ? ((d.fernCompleted / d.completedTasks) * 100).toFixed(1) : '0.0'}% ของงานที่เสร็จ</div>
      </div>
      <div class="kpi-card" style="--accent: #0284c7;">
        <div class="kpi-header"><span class="kpi-title">Streak & ความสม่ำเสมอ</span><span>🔥</span></div>
        <div class="kpi-value">${d.longestStreak} <span style="font-size: 1.05rem; color: var(--muted); font-weight: 500;">วันติด (Max)</span></div>
        <div class="kpi-desc">Streak ปัจจุบัน ${d.currentStreak} วัน • Active รวม ${d.activeDaysCount} วัน</div>
      </div>
      <div class="kpi-card" style="--accent: #d97706;">
        <div class="kpi-header"><span class="kpi-title">งานค้างสะสม</span><span>⏳</span></div>
        <div class="kpi-value" style="color: var(--yellow);">${d.pendingCount}</div>
        <div class="kpi-desc">Daily ${d.cardTypeStats.daily.total - d.cardTypeStats.daily.done} • Topic ${d.cardTypeStats.topic.total - d.cardTypeStats.topic.done}</div>
      </div>
    </div>

    <div class="tabs-bar">
      <button class="tab-btn active" onclick="switchTab('tab-overview', this)">📌 สรุปภาพรวม (Overview)</button>
      <button class="tab-btn" onclick="switchTab('tab-tags', this)">🏷️ แท็ก & การแจ้งเตือน (Tags & Reminders)</button>
      <button class="tab-btn" onclick="switchTab('tab-habits', this)">⏱️ พฤติกรรมตามเวลา (Habits & Hours)</button>
      <button class="tab-btn" onclick="switchTab('tab-timeline', this)">📈 ไทม์ไลน์รายวัน (Timeline & Growth)</button>
      <button class="tab-btn" onclick="switchTab('tab-projects', this)">📑 การ์ดโปรเจกต์ & งานค้าง (Projects & Backlog)</button>
    </div>

    <div id="tab-overview" class="tab-pane active">
      <div class="mini-stat-grid">
        <div class="mini-stat">
          <div class="mini-stat-label">📅 Daily Cards (${d.cardTypeStats.daily.cards} ใบ)</div>
          <div class="mini-stat-val" style="color: var(--green);">${d.cardTypeStats.daily.rate}%</div>
          <div class="mini-stat-sub">สำเร็จ ${d.cardTypeStats.daily.done} / ${d.cardTypeStats.daily.total} งาน</div>
        </div>
        <div class="mini-stat">
          <div class="mini-stat-label">📑 Topic & Project Cards (${d.cardTypeStats.topic.cards} ใบ)</div>
          <div class="mini-stat-val" style="color: var(--accent);">${d.cardTypeStats.topic.rate}%</div>
          <div class="mini-stat-sub">สำเร็จ ${d.cardTypeStats.topic.done} / ${d.cardTypeStats.topic.total} งาน</div>
        </div>
        <div class="mini-stat">
          <div class="mini-stat-label">⏰ งานตั้งเวลาเตือน (!HH.MM / !!)</div>
          <div class="mini-stat-val" style="color: var(--most-color);">${d.reminderStats.timedRate}%</div>
          <div class="mini-stat-sub">สำเร็จ ${d.reminderStats.timedDone} / ${d.reminderStats.timedTotal} งาน (ปกติ ${d.reminderStats.untimedRate}%)</div>
        </div>
        <div class="mini-stat">
          <div class="mini-stat-label">🏷️ แท็กยอดนิยมอันดับ 1</div>
          <div class="mini-stat-val" style="color: var(--fern-color);">${d.topTags[0] ? escapeHtml(d.topTags[0].tag) : '-'}</div>
          <div class="mini-stat-sub">${d.topTags[0] ? `${d.topTags[0].done} / ${d.topTags[0].total} งาน (${d.topTags[0].rate}%)` : 'ยังไม่มีข้อมูลแท็ก'}</div>
        </div>
      </div>

      <div class="grid-wide-side">
        <div>
          <div class="card">
            <h3 class="card-title">💡 เจาะลึกสถิติสำคัญ (Key Discoveries)</h3>
            <p class="card-desc">ประมวลผลอัตโนมัติจากข้อมูลจริงใน Firestore</p>
            <div class="insight-item">
              <div class="insight-icon">🎯</div>
              <div class="insight-content">
                <h4>อัตราความสำเร็จรวม ${d.completionRate}% (Daily ${d.discoveries.dailyRate}% vs Topic ${d.discoveries.topicRate}%)</h4>
                <p>มีวันที่เคลียร์งานสำเร็จรวม ${d.activeDaysCount} วัน เฉลี่ยวันละ ${d.avgTasksPerDay} งาน โดยทำสถิติต่อเนื่องสูงสุด ${d.longestStreak} วันติดกัน</p>
              </div>
            </div>
            <div class="insight-item">
              <div class="insight-icon">⚡</div>
              <div class="insight-content">
                <h4>วัน${d.discoveries.bestDowName}คือ "Super Productivity Day" ของทั้งคู่</h4>
                <p>วัน${d.discoveries.bestDowName}มียอดเคลียร์งานรวมสูงสุดในสัปดาห์ (Most ${d.discoveries.bestDowMost} งาน, Fern ${d.discoveries.bestDowFern} งาน)</p>
              </div>
            </div>
            <div class="insight-item">
              <div class="insight-icon">🌙</div>
              <div class="insight-content">
                <h4>Peak Productivity Hours (เวลาไทย UTC+7)</h4>
                <p>Most เคลียร์งานสูงสุดช่วง ${d.discoveries.mostPeakHr} (${d.discoveries.mostPeakCount} งาน) ส่วน Fern เคลียร์งานสูงสุดช่วง ${d.discoveries.fernPeakHr} (${d.discoveries.fernPeakCount} งาน)</p>
              </div>
            </div>
            <div class="insight-item">
              <div class="insight-icon">⏰</div>
              <div class="insight-content">
                <h4>ประสิทธิภาพการตั้งแจ้งเตือน (!HH.MM & !!HH.MM)</h4>
                <p>งานที่มีเวลาแจ้งเตือน ${d.reminderStats.timedTotal} งาน ทำสำเร็จ ${d.discoveries.timedRate}% เทียบกับงานทั่วไปที่ ${d.discoveries.untimedRate}% (ตรงเวลา ${d.reminderStats.exactTotal} งาน, ล่วงหน้า 15 นาที ${d.reminderStats.advanceTotal} งาน)</p>
              </div>
            </div>
          </div>
          <div class="card">
            <h3 class="card-title">🔁 สิ่งที่ทำบ่อยที่สุด (Top Recurring Habits)</h3>
            <p class="card-desc">กิจวัตรและคำที่ถูกบันทึกลงในการ์ดบ่อยที่สุด</p>
            <div class="habits-grid">
              ${d.topHabits.map(([task, count]) => `
                <div class="habit-card">
                  <span>${escapeHtml(task)}</span>
                  <span class="habit-count">${count} ครั้ง</span>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
        <div>
          <div class="card">
            <h3 class="card-title">👥 สัดส่วนการเป็นเจ้าของการ์ด (Card Ownership)</h3>
            <p class="card-desc">แบ่งตามผู้รับผิดชอบหลักของการ์ดทั้ง ${d.totalCards} ใบ</p>
            <div class="chart-box" style="height: 240px;"><canvas id="assigneeChart"></canvas></div>
          </div>
          <div class="card">
            <h3 class="card-title">📊 ปริมาณงานรายเดือน (Monthly Trend)</h3>
            <p class="card-desc">เปรียบเทียบจำนวนงานทั้งหมดกับงานที่เสร็จ</p>
            <div class="chart-box" style="height: 250px;"><canvas id="monthlyChart"></canvas></div>
          </div>
        </div>
      </div>
    </div>

    <div id="tab-tags" class="tab-pane">
      <div class="grid-2">
        <div class="card">
          <h3 class="card-title">🏷️ ปริมาณงานแยกตามหมวดหมู่ (#hashtag)</h3>
          <p class="card-desc">เปรียบเทียบงานที่เสร็จแล้วกับงานที่ค้างในแต่ละแท็ก (Top 12)</p>
          <div class="chart-box" style="height: 320px;"><canvas id="tagsChart"></canvas></div>
        </div>
        <div class="card">
          <h3 class="card-title">⏰ ประสิทธิภาพการตั้งแจ้งเตือน (Reminder Effectiveness)</h3>
          <p class="card-desc">เปรียบเทียบอัตราความสำเร็จของงานที่ตั้งเวลาเตือน (!HH.MM / !!HH.MM) กับงานทั่วไป</p>
          <div class="table-responsive" style="margin-top: 12px;">
            <table>
              <thead>
                <tr><th>ประเภทงาน</th><th>ทั้งหมด</th><th>สำเร็จ</th><th>อัตราสำเร็จ</th></tr>
              </thead>
              <tbody>
                <tr>
                  <td style="font-weight: 600;">🔔 เตือนตรงเวลา (!HH.MM)</td>
                  <td style="font-family: var(--font-mono);">${d.reminderStats.exactTotal}</td>
                  <td style="font-family: var(--font-mono); color: var(--green); font-weight: 600;">${d.reminderStats.exactDone}</td>
                  <td style="font-family: var(--font-mono); font-weight: 700;">${d.reminderStats.exactTotal > 0 ? Math.round((d.reminderStats.exactDone / d.reminderStats.exactTotal) * 100) : 0}%</td>
                </tr>
                <tr>
                  <td style="font-weight: 600;">⚡ เตือนล่วงหน้า 15 นาที (!!HH.MM)</td>
                  <td style="font-family: var(--font-mono);">${d.reminderStats.advanceTotal}</td>
                  <td style="font-family: var(--font-mono); color: var(--green); font-weight: 600;">${d.reminderStats.advanceDone}</td>
                  <td style="font-family: var(--font-mono); font-weight: 700;">${d.reminderStats.advanceTotal > 0 ? Math.round((d.reminderStats.advanceDone / d.reminderStats.advanceTotal) * 100) : 0}%</td>
                </tr>
                <tr>
                  <td style="font-weight: 600;">📝 งานทั่วไป (ไม่ตั้งเวลา)</td>
                  <td style="font-family: var(--font-mono);">${d.reminderStats.untimedTotal}</td>
                  <td style="font-family: var(--font-mono); color: var(--green); font-weight: 600;">${d.reminderStats.untimedDone}</td>
                  <td style="font-family: var(--font-mono); font-weight: 700;">${d.reminderStats.untimedRate}%</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <div class="card">
        <h3 class="card-title">📋 รายละเอียดประสิทธิภาพรายแท็ก (Tag Breakdown)</h3>
        <p class="card-desc">แสดงจำนวนงาน อัตราสำเร็จ และผู้ที่เคลียร์งานในแต่ละหมวดหมู่</p>
        <div class="table-responsive">
          <table>
            <thead>
              <tr><th>แท็ก</th><th>ทั้งหมด</th><th>สำเร็จ</th><th>ค้าง</th><th>Most</th><th>Fern</th><th>อัตราสำเร็จ</th></tr>
            </thead>
            <tbody>
              ${d.topTags.length === 0 ? '<tr><td colspan="7" style="text-align:center;color:var(--muted);">ยังไม่มีข้อมูล #hashtag ในระบบ</td></tr>' : d.topTags.map(t => `
                <tr>
                  <td style="font-weight: 700; font-family: var(--font-mono);">${escapeHtml(t.tag)}</td>
                  <td style="font-family: var(--font-mono);">${t.total}</td>
                  <td style="font-family: var(--font-mono); color: var(--green); font-weight: 600;">${t.done}</td>
                  <td style="font-family: var(--font-mono); color: var(--yellow);">${t.pending}</td>
                  <td style="font-family: var(--font-mono); color: var(--most-color);">${t.most}</td>
                  <td style="font-family: var(--font-mono); color: var(--fern-color);">${t.fern}</td>
                  <td>
                    <div style="display: flex; align-items: center; gap: 10px;">
                      <div class="progress-bar"><div class="progress-fill" style="width: ${t.rate}%; background: ${t.rate >= 80 ? 'var(--green)' : t.rate >= 50 ? 'var(--accent)' : 'var(--yellow)'};"></div></div>
                      <span style="font-size: 0.82rem; font-weight: 600; font-family: var(--font-mono);">${t.rate}%</span>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div id="tab-habits" class="tab-pane">
      <div class="card">
        <h3 class="card-title">🗓️ แผนที่ความหนาแน่นตามวันและชั่วโมง (7×24 Activity Heatmap)</h3>
        <p class="card-desc">แสดงจำนวนงานที่เคลียร์สำเร็จแยกตามวันในสัปดาห์และชั่วโมง (เวลาไทย UTC+7)</p>
        <div class="heatmap-wrap">
          <div id="heatmapGrid" class="heatmap-grid"></div>
        </div>
      </div>
      <div class="grid-2">
        <div class="card">
          <h3 class="card-title">⏰ ช่วงเวลาที่เคลียร์งานสำเร็จในแต่ละวัน (Hour of Day)</h3>
          <p class="card-desc">เวลาในประเทศไทย (Asia/Bangkok UTC+7)</p>
          <div class="chart-box" style="height: 320px;"><canvas id="hourlyChart"></canvas></div>
        </div>
        <div class="card">
          <h3 class="card-title">📅 งานที่สำเร็จแบ่งตามวันในสัปดาห์ (Day of Week)</h3>
          <p class="card-desc">วัน${d.discoveries.bestDowName}เป็นวันที่มีผลงานรวมสูงสุดของทั้งคู่</p>
          <div class="chart-box" style="height: 320px;"><canvas id="dayOfWeekChart"></canvas></div>
        </div>
      </div>
      <div class="card">
        <h3 class="card-title">🏆 10 วันที่มีสถิติเคลียร์งานสูงสุด (Top 10 Productive Days)</h3>
        <p class="card-desc">วันที่ทั้งคู่รวมพลังกันเคลียร์งานได้มากที่สุดเป็นประวัติการณ์</p>
        <div class="table-responsive">
          <table>
            <thead>
              <tr><th>อันดับ</th><th>วันที่ (Date)</th><th>Most เคลียร์</th><th>Fern เคลียร์</th><th>รวมเสร็จสิ้น</th><th>สถานะ</th></tr>
            </thead>
            <tbody>
              ${d.topDays.map((day, idx) => `
                <tr>
                  <td style="font-weight: 700;">#${idx + 1}</td>
                  <td style="font-family: var(--font-mono); font-weight: 600;">${day.date}</td>
                  <td style="color: var(--most-color); font-weight: 600;">${day.most} งาน</td>
                  <td style="color: var(--fern-color); font-weight: 600;">${day.fern} งาน</td>
                  <td style="font-weight: 700; font-size: 1.05rem;">${day.total} งาน</td>
                  <td><span class="pill ${idx < 2 ? 'pill-both' : 'pill-most'}">${idx < 2 ? '🔥 วันสถิติสูงสุด' : '⭐ โฟกัสสูง'}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div id="tab-timeline" class="tab-pane">
      <div class="card">
        <h3 class="card-title">📈 กราฟการเติบโตสะสมของงานที่สำเร็จ (Cumulative Growth)</h3>
        <p class="card-desc">เส้นทางการเคลียร์งานเติบโตอย่างต่อเนื่องจาก 0 จนถึง ${d.completedTasks} รายการ</p>
        <div class="chart-box" style="height: 320px;"><canvas id="cumulativeChart"></canvas></div>
      </div>
      <div class="card">
        <h3 class="card-title">📊 กราฟกิจกรรมรายวันตลอด ${d.activeDaysCount} วันที่ Active (Daily Activity)</h3>
        <p class="card-desc">แท่งซ้อนแสดงจำนวนงานที่ Most (สีฟ้า) และ Fern (สีชมพู) เคลียร์ในแต่ละวัน</p>
        <div class="chart-box" style="height: 320px;"><canvas id="timelineChart"></canvas></div>
      </div>
    </div>

    <div id="tab-projects" class="tab-pane">
      <div class="card">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 16px;">
          <div>
            <h3 class="card-title">📑 การ์ดหัวข้อและโปรเจกต์พิเศษ (${d.topicCards.length} Topic Cards)</h3>
            <p class="card-desc" style="margin-bottom: 0;">การ์ดเป้าหมายนอกเหนือจากการ์ดรายวัน</p>
          </div>
          <input type="text" id="projectSearch" class="search-input" placeholder="🔍 ค้นหาการ์ดหัวข้อ..." oninput="filterTopicTable()">
        </div>
        <div class="table-responsive">
          <table id="topicTable">
            <thead>
              <tr><th>ชื่อการ์ด</th><th>ผู้รับผิดชอบ</th><th>ความคืบหน้า</th><th>อัตราสำเร็จ</th><th>วันที่สร้าง</th><th>สถานะ</th></tr>
            </thead>
            <tbody>
              ${d.topicCards.map(c => `
                <tr>
                  <td style="font-weight: 600;">${escapeHtml(c.title)}${c.isArchived ? ' <span class="pill pill-yellow" style="margin-left:6px;">ARCHIVED</span>' : ''}</td>
                  <td><span class="pill ${c.assignee === 'most' ? 'pill-most' : c.assignee === 'fern' ? 'pill-fern' : 'pill-both'}">${(c.assignee || 'both').toUpperCase()}</span></td>
                  <td style="font-family: var(--font-mono); font-weight: 600;">${c.done} / ${c.total}</td>
                  <td>
                    <div style="display: flex; align-items: center; gap: 10px;">
                      <div class="progress-bar"><div class="progress-fill" style="width: ${c.rate}%; background: ${c.rate === 100 ? 'var(--green)' : c.rate > 50 ? 'var(--accent)' : 'var(--yellow)'};"></div></div>
                      <span style="font-size: 0.82rem; font-weight: 600; font-family: var(--font-mono);">${c.rate}%</span>
                    </div>
                  </td>
                  <td style="font-size: 0.85rem; color: var(--muted);">${c.createdAt || '-'}</td>
                  <td><span class="pill ${c.rate === 100 ? 'pill-both' : c.rate === 0 ? 'pill-yellow' : 'pill-most'}">${c.rate === 100 ? '✅ เสร็จสิ้นแล้ว' : c.rate === 0 ? '⏳ รอดำเนินการ' : '🏃 กำลังทำอยู่'}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
      <div class="card">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 16px;">
          <div>
            <h3 class="card-title">⏳ งานที่ค้างอยู่นานที่สุด (Longest Standing Tasks)</h3>
            <p class="card-desc" style="margin-bottom: 0;">รายการงานที่ยังไม่ได้ติ๊กเสร็จในการ์ดที่ยังไม่ Archive (Top 25)</p>
          </div>
          <div class="filter-pills">
            <button class="filter-pill active" onclick="filterBacklog('all', this)">ALL</button>
            <button class="filter-pill" onclick="filterBacklog('most', this)">MOST</button>
            <button class="filter-pill" onclick="filterBacklog('fern', this)">FERN</button>
            <button class="filter-pill" onclick="filterBacklog('both', this)">BOTH</button>
          </div>
        </div>
        <div class="table-responsive">
          <table id="backlogTable">
            <thead>
              <tr><th>ชื่องาน</th><th>การ์ดต้นทาง</th><th>ผู้รับผิดชอบ</th><th>ระยะเวลาที่ค้าง</th><th>วันที่สร้างการ์ด</th></tr>
            </thead>
            <tbody>
              ${d.longestPending.map(item => `
                <tr data-assignee="${item.assignee}">
                  <td style="font-weight: 600;">${escapeHtml(item.text)}</td>
                  <td style="color: var(--muted);">${escapeHtml(item.cardTitle)}</td>
                  <td><span class="pill ${item.assignee === 'most' ? 'pill-most' : item.assignee === 'fern' ? 'pill-fern' : 'pill-both'}">${(item.assignee || 'both').toUpperCase()}</span></td>
                  <td style="font-weight: 700; color: var(--yellow);">${item.daysPending} วัน</td>
                  <td style="font-size: 0.85rem; color: var(--muted);">${item.createdAt || '-'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
    <footer>Dual Todo Analytics Dashboard • Generated with export-insights.mjs</footer>
  </div>
  <script>
    function switchTab(tabId, el) {
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.getElementById(tabId).classList.add('active');
      el.classList.add('active');
      setTimeout(() => Object.values(charts).forEach(c => c?.resize()), 50);
    }
    function filterTopicTable() {
      const q = document.getElementById('projectSearch').value.toLowerCase();
      document.querySelectorAll('#topicTable tbody tr').forEach(r => {
        r.style.display = r.cells[0].textContent.toLowerCase().includes(q) ? '' : 'none';
      });
    }
    function filterBacklog(assignee, btn) {
      document.querySelectorAll('.filter-pill').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('#backlogTable tbody tr').forEach(r => {
        r.style.display = (assignee === 'all' || r.dataset.assignee === assignee) ? '' : 'none';
      });
    }
    const themeBtn = document.getElementById('themeBtn');
    themeBtn.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      initCharts(next);
      renderHeatmap(next);
    });
    const timelineLabels = ${JSON.stringify(d.timelineLabels)};
    const mostDaily = ${JSON.stringify(d.mostDaily)};
    const fernDaily = ${JSON.stringify(d.fernDaily)};
    const cumulativeData = ${JSON.stringify(d.cumulativeData)};
    const hourlyMost = ${JSON.stringify(d.completedByHour.most)};
    const hourlyFern = ${JSON.stringify(d.completedByHour.fern)};
    const dowMost = ${JSON.stringify(d.completedByDow.most)};
    const dowFern = ${JSON.stringify(d.completedByDow.fern)};
    const monthlyLabels = ${JSON.stringify(Object.keys(d.monthlyStats))};
    const monthlyCompleted = ${JSON.stringify(Object.values(d.monthlyStats).map(m => m.completed))};
    const monthlyTotal = ${JSON.stringify(Object.values(d.monthlyStats).map(m => m.total))};
    const topTags = ${JSON.stringify(d.topTags)};
    const heatmapMatrix = ${JSON.stringify(d.heatmapMatrix)};

    function renderHeatmap(theme) {
      const grid = document.getElementById('heatmapGrid');
      if (!grid) return;
      const isDark = theme === 'dark';
      const days = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
      let maxVal = 1;
      heatmapMatrix.forEach(row => row.forEach(v => { if (v > maxVal) maxVal = v; }));
      let html = '<div></div>';
      for (let h = 0; h < 24; h++) {
        html += '<div class="heatmap-hour">' + String(h).padStart(2, '0') + '</div>';
      }
      for (let d = 0; d < 7; d++) {
        html += '<div class="heatmap-day">' + days[d] + '</div>';
        for (let h = 0; h < 24; h++) {
          const val = heatmapMatrix[d][h];
          const ratio = val / maxVal;
          let bg = isDark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.03)';
          let color = 'transparent';
          if (val > 0) {
            const alpha = (0.18 + ratio * 0.72).toFixed(2);
            bg = isDark ? 'rgba(56, 189, 248, ' + alpha + ')' : 'rgba(37, 99, 235, ' + alpha + ')';
            color = ratio > 0.5 ? '#ffffff' : (isDark ? '#e2e8f0' : '#0f172a');
          }
          html += '<div class="heatmap-cell" title="' + days[d] + ' ' + String(h).padStart(2, '0') + ':00 — ' + val + ' งาน" style="background:' + bg + ';color:' + color + ';">' + (val > 0 ? val : '') + '</div>';
        }
      }
      grid.innerHTML = html;
    }

    let charts = {};
    function initCharts(theme) {
      const isDark = theme === 'dark';
      const textColor = isDark ? '#cbd5e1' : '#475569';
      const gridColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)';
      Chart.defaults.color = textColor;
      Chart.defaults.font.family = "'Inter', 'Prompt', sans-serif";
      Object.values(charts).forEach(c => c?.destroy());
      const ctxTags = document.getElementById('tagsChart')?.getContext('2d');
      if (ctxTags) charts.tags = new Chart(ctxTags, {
        type: 'bar',
        data: {
          labels: topTags.map(t => t.tag),
          datasets: [
            { label: 'สำเร็จแล้ว', data: topTags.map(t => t.done), backgroundColor: '#10b981', borderRadius: 4 },
            { label: 'ค้างอยู่', data: topTags.map(t => t.pending), backgroundColor: '#f59e0b', borderRadius: 4 }
          ]
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          scales: { x: { stacked: true, grid: { color: gridColor }, beginAtZero: true }, y: { stacked: true, grid: { display: false } } }
        }
      });
      const ctxT = document.getElementById('timelineChart')?.getContext('2d');
      if (ctxT) charts.timeline = new Chart(ctxT, {
        type: 'bar',
        data: {
          labels: timelineLabels.map(l => l.slice(5)),
          datasets: [
            { label: 'Most', data: mostDaily, backgroundColor: '#3b82f6', borderRadius: 4 },
            { label: 'Fern', data: fernDaily, backgroundColor: '#ec4899', borderRadius: 4 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, grid: { color: gridColor }, beginAtZero: true } }
        }
      });
      const ctxC = document.getElementById('cumulativeChart')?.getContext('2d');
      if (ctxC) charts.cumulative = new Chart(ctxC, {
        type: 'line',
        data: {
          labels: timelineLabels.map(l => l.slice(5)),
          datasets: [{ label: 'งานสะสม', data: cumulativeData, borderColor: '#10b981', backgroundColor: 'rgba(16, 185, 129, 0.08)', fill: true, tension: 0.25, borderWidth: 2.5, pointRadius: 0 }]
        },
        options: { responsive: true, maintainAspectRatio: false, scales: { x: { grid: { display: false } }, y: { grid: { color: gridColor }, beginAtZero: true } }, plugins: { legend: { display: false } } }
      });
      const ctxH = document.getElementById('hourlyChart')?.getContext('2d');
      if (ctxH) charts.hourly = new Chart(ctxH, {
        type: 'line',
        data: {
          labels: Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0') + ':00'),
          datasets: [
            { label: 'Most', data: hourlyMost, borderColor: '#3b82f6', backgroundColor: 'rgba(59, 130, 246, 0.08)', tension: 0.35, fill: true, borderWidth: 2.5 },
            { label: 'Fern', data: hourlyFern, borderColor: '#ec4899', backgroundColor: 'rgba(236, 72, 153, 0.08)', tension: 0.35, fill: true, borderWidth: 2.5 }
          ]
        },
        options: { responsive: true, maintainAspectRatio: false, scales: { x: { grid: { display: false } }, y: { grid: { color: gridColor }, beginAtZero: true } } }
      });
      const ctxD = document.getElementById('dayOfWeekChart')?.getContext('2d');
      if (ctxD) charts.dow = new Chart(ctxD, {
        type: 'bar',
        data: {
          labels: ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัส', 'ศุกร์', 'เสาร์'],
          datasets: [
            { label: 'Most', data: dowMost, backgroundColor: '#3b82f6', borderRadius: 4 },
            { label: 'Fern', data: dowFern, backgroundColor: '#ec4899', borderRadius: 4 }
          ]
        },
        options: { responsive: true, maintainAspectRatio: false, scales: { x: { grid: { display: false } }, y: { grid: { color: gridColor }, beginAtZero: true } } }
      });
      const ctxM = document.getElementById('monthlyChart')?.getContext('2d');
      if (ctxM) charts.monthly = new Chart(ctxM, {
        type: 'bar',
        data: {
          labels: monthlyLabels,
          datasets: [
            { label: 'สำเร็จแล้ว', data: monthlyCompleted, backgroundColor: '#10b981', borderRadius: 4 },
            { label: 'ทั้งหมด', data: monthlyTotal, backgroundColor: isDark ? '#334155' : '#e2e8f0', borderRadius: 4 }
          ]
        },
        options: { responsive: true, maintainAspectRatio: false, scales: { x: { grid: { display: false } }, y: { grid: { color: gridColor }, beginAtZero: true } } }
      });
      const ctxA = document.getElementById('assigneeChart')?.getContext('2d');
      if (ctxA) charts.assignee = new Chart(ctxA, {
        type: 'doughnut',
        data: {
          labels: ['Most (' + ${d.cardAssignees.most} + ')', 'Fern (' + ${d.cardAssignees.fern} + ')', 'Both (' + ${d.cardAssignees.both} + ')'],
          datasets: [{ data: [${d.cardAssignees.most}, ${d.cardAssignees.fern}, ${d.cardAssignees.both}], backgroundColor: ['#3b82f6', '#ec4899', '#10b981'], borderWidth: 0 }]
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
      });
    }
    initCharts('light');
    renderHeatmap('light');
  </script>
</body>
</html>`;
}

run().catch(e => {
  console.error('Fatal error:', e);
  process.exit(1);
});
