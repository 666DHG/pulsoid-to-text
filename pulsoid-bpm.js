#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const process = require('node:process');

// ─── Argument parsing ───────────────────────────────────────────────────────

const HELP = `
Usage: node pulsoid-bpm.js <widget-url> [options]

Arguments:
  <widget-url>    PULSOID widget URL (e.g. https://pulsoid.net/widget/view/<uuid>)

Options:
  --output, -o <path>  Output file path (default: ./bpm.txt)
  --quiet, -q          Suppress info logs, only show errors
  --test, -t           Use test/demo WebSocket (simulated BPM, no real device needed)
  --help, -h           Show this help
`;

const TEST_WS_URL = 'wss://ramiel2.pulsoid.net/listen/7f20184a-5fcf-11e6-8b77-86f30ca893d3';

function parseArgs() {
  const args = process.argv.slice(2);
  let url = null;
  let outputPath = 'bpm.txt';
  let quiet = false;
  let testMode = false;

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--help':
      case '-h':
        process.stderr.write(HELP);
        process.exit(0);
      case '--output':
      case '-o':
        outputPath = args[++i];
        if (!outputPath) {
          process.stderr.write('Error: --output requires a file path\n');
          process.exit(1);
        }
        break;
      case '--test':
      case '-t':
        testMode = true;
        break;
      case '--quiet':
      case '-q':
        quiet = true;
        break;
      default:
        if (!url) {
          url = args[i];
        } else {
          process.stderr.write(`Error: unexpected argument "${args[i]}"\n`);
          process.exit(1);
        }
    }
  }

  if (!url) {
    process.stderr.write('Error: missing widget URL\n');
    process.stderr.write(HELP);
    process.exit(1);
  }

  // Auto-detect test mode from URL query parameter
  try {
    if (new URL(url).searchParams.get('test') === 'true') {
      testMode = true;
    }
  } catch { /* URL parse will fail later in extractWidgetId */ }

  return { url, outputPath, quiet, testMode };
}

// ─── Widget ID extraction ───────────────────────────────────────────────────

function extractWidgetId(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid URL: "${url}"`);
  }

  if (!parsed.hostname.endsWith('pulsoid.net')) {
    throw new Error(`URL must be a pulsoid.net domain, got "${parsed.hostname}"`);
  }

  const match = parsed.pathname.match(/^\/widget\/view\/([a-f0-9-]{36})$/i);
  if (!match) {
    throw new Error(
      `URL path must be /widget/view/<UUID>, got "${parsed.pathname}"`
    );
  }

  return match[1];
}

// ─── JSON-RPC API call ──────────────────────────────────────────────────────

async function getRamielUrl(widgetId) {
  const response = await fetch('https://pulsoid.net/v1/api/public/rpc', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'PulsoidBpmExtractor-OpenSourceStudyProject/1.0',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'getWidget',
      params: { widgetId },
      id: '1',
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`PULSOID API returned ${response.status}${body ? ': ' + body : ''}`);
  }

  const data = await response.json();
  if (!data.result?.ramielUrl) {
    throw new Error(
      `No WebSocket URL (ramielUrl) in response. Widget may be invalid or deleted.\n` +
      `Response: ${JSON.stringify(data)}`
    );
  }

  return data.result.ramielUrl;
}

async function getRamielUrlWithRetry(widgetId, maxRetries = 3) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await getRamielUrl(widgetId);
    } catch (err) {
      if (attempt === maxRetries) throw err;
      process.stderr.write(`[!] API call failed (${attempt}/${maxRetries}): ${err.message}. Retrying in 2s...\n`);
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

// ─── Atomic file write ──────────────────────────────────────────────────────

async function writeBpmAtomic(filePath, bpm) {
  const tmp = filePath + '.tmp';
  await fs.writeFile(tmp, String(bpm), 'utf-8');
  await fs.rename(tmp, filePath);
}

// ─── WebSocket connection ───────────────────────────────────────────────────

const MAX_BACKOFF_MS = 30_000;

async function connectLoop(ramielUrl, outputPath, quiet) {
  let backoff = 1_000;
  let shuttingDown = false;
  let lastBpm = null;

  const cleanup = () => {
    shuttingDown = true;
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  while (!shuttingDown) {
    try {
      await connectOnce(ramielUrl, outputPath, quiet, () => shuttingDown, (bpm) => {
        lastBpm = bpm;
        backoff = 1_000; // reset backoff on successful message
      });
      // connectOnce returned normally = clean shutdown
      break;
    } catch (err) {
      if (shuttingDown) break;
      const sec = Math.round(backoff / 1000);
      process.stderr.write(`[!] ${err.message}. Reconnecting in ${sec}s...\n`);
      await sleep(Math.min(backoff, MAX_BACKOFF_MS));
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
    }
  }

  process.removeListener('SIGINT', cleanup);
  process.removeListener('SIGTERM', cleanup);

  if (lastBpm !== null && !quiet) {
    process.stderr.write(`Stopped. Last BPM: ${lastBpm}\n`);
  }
}

function connectOnce(ramielUrl, outputPath, quiet, isShuttingDown, onMessage) {
  return new Promise((resolve, reject) => {
    let ws;
    try {
      ws = new WebSocket(ramielUrl);
    } catch (err) {
      return reject(new Error(`Failed to create WebSocket: ${err.message}`));
    }

    let cleanClose = false;

    ws.onopen = () => {
      if (!quiet) process.stderr.write('Connected. Waiting for heart rate data...\n');
    };

    ws.onmessage = (event) => {
      if (isShuttingDown()) return;

      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return; // skip unparseable messages
      }

      const bpm = msg?.data?.heartRate;
      if (typeof bpm !== 'number') return;  // no heart rate in this message
      if (bpm === 0) return;                // PULSOID sentinel for "no data"

      // Write atomically
      writeBpmAtomic(outputPath, bpm).catch(err => {
        process.stderr.write(`[!] File write error: ${err.message}\n`);
      });

      if (!quiet) process.stderr.write(`BPM: ${bpm}\n`);
      onMessage(bpm);
    };

    ws.onerror = (err) => {
      if (!quiet) process.stderr.write(`[!] WebSocket error: ${err?.message || 'unknown'}\n`);
    };

    ws.onclose = (event) => {
      if (isShuttingDown()) {
        cleanClose = true;
        return resolve();
      }
      // code 1000 = normal closure (initiated by us)
      if (event.code === 1000 && cleanClose) {
        return resolve();
      }
      reject(new Error(`WebSocket closed: code=${event.code}${event.reason ? ' reason=' + event.reason : ''}`));
    };

    // Handle shutdown while connected
    const shutdownInterval = setInterval(() => {
      if (isShuttingDown()) {
        cleanClose = true;
        ws.close(1000, 'User stopped');
        clearInterval(shutdownInterval);
      }
    }, 200);

    // Also listen for one-time shutdown signals
    const onSig = () => {
      cleanClose = true;
      ws.close(1000, 'User stopped');
    };
    process.once('SIGINT', onSig);
    process.once('SIGTERM', onSig);
  });
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ─── Main ───────────────────────────────────────────────────────────────────

async function main() {
  const { url, outputPath, quiet, testMode } = parseArgs();

  let ramielUrl;

  if (testMode) {
    if (!quiet) process.stderr.write('Test mode — using simulated BPM data (no real device needed)\n');
    ramielUrl = TEST_WS_URL;
  } else {
    const widgetId = extractWidgetId(url);
    if (!quiet) process.stderr.write(`Widget: ${widgetId}\n`);

    if (!quiet) process.stderr.write('Fetching WebSocket URL from PULSOID API...\n');
    ramielUrl = await getRamielUrlWithRetry(widgetId);
  }

  if (!quiet) process.stderr.write(`Output: ${outputPath}\n`);
  if (!quiet) process.stderr.write('Connecting...\n');

  await connectLoop(ramielUrl, outputPath, quiet);
}

main().catch(err => {
  process.stderr.write(`Fatal: ${err.message}\n`);
  process.exit(1);
});
