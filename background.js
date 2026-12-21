chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

function notifyTabChange(tabId, url) {
  chrome.runtime.sendMessage({ type: 'TAB_UPDATED', tabId, url }).catch(() => {});
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!tab?.active) return;
  if (changeInfo.status === 'complete' || changeInfo.url) {
    notifyTabChange(tabId, tab.url || changeInfo.url || '');
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    notifyTabChange(tabId, tab.url || '');
  } catch {
    // Ignore closed/inaccessible tabs
  }
});
