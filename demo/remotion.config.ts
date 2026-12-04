import { Config } from '@remotion/cli/config';

// Remotion's own headless browser may fail to unpack on Windows; Edge, which Windows 11 has, works.
// Set REMOTION_BROWSER to another Chromium-based browser to use that instead.
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = process.env.REMOTION_BROWSER || (process.platform === 'win32' ? edge : null);
if (browser) Config.setBrowserExecutable(browser);
