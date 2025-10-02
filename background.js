chrome.runtime.onInstalled.addListener((details) => {
  console.log("Tab Locker Extension Installed");
  
  // Set default settings if not already set
  chrome.storage.local.get(['autoLockTime', 'autoLockEnabled'], (result) => {
    const updates = {};
    
    if (typeof result.autoLockTime !== 'number') {
      updates.autoLockTime = 5; // Default 5 minutes
    }
    
    if (typeof result.autoLockEnabled !== 'boolean') {
      updates.autoLockEnabled = false; // Default disabled for better UX
    }
    
    if (Object.keys(updates).length > 0) {
      chrome.storage.local.set(updates);
    }
  });
  
  // Clean up any orphaned lock states on install
  if (details.reason === 'install') {
    chrome.storage.local.get(null, (items) => {
      const keysToRemove = Object.keys(items).filter(key => key.startsWith('tabLocked_'));
      if (keysToRemove.length > 0) {
        chrome.storage.local.remove(keysToRemove);
      }
    });
    
    chrome.action.setBadgeText({ text: 'NEW' });
    chrome.action.setBadgeBackgroundColor({ color: '#007bff' });
    
    // Clear badge after 10 seconds
    setTimeout(() => {
      chrome.action.setBadgeText({ text: '' });
    }, 10000);
  }
});

// CRITICAL: Inject into existing tabs on extension start
chrome.runtime.onStartup.addListener(() => {
  injectIntoExistingTabs();
});

// Also inject when extension is installed/enabled
chrome.runtime.onInstalled.addListener(() => {
  setTimeout(injectIntoExistingTabs, 1000);
});

function injectIntoExistingTabs() {
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach((tab) => {
      if (canInjectIntoTab(tab)) {
        // Inject emergency CSS first, then other CSS, then script
        chrome.scripting.insertCSS({
          target: { tabId: tab.id },
          files: ['emergency-block.css', 'lock.css']
        }).then(() => {
          return chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['content.js']
          });
        }).catch(() => {
          // Ignore injection failures
        });
      }
    });
  });
}

function canInjectIntoTab(tab) {
  return tab.url && 
         !tab.url.startsWith('chrome://') && 
         !tab.url.startsWith('chrome-extension://') &&
         !tab.url.startsWith('chrome-search://') &&
         !tab.url.startsWith('edge://') &&
         !tab.url.startsWith('moz-extension://') &&
         !tab.url.startsWith('about:') &&
         !tab.url.startsWith('data:');
}

// Aggressive injection on navigation
chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  if (details.frameId === 0 && canInjectIntoUrl(details.url)) {
    // Inject as early as possible
    setTimeout(() => {
      chrome.scripting.insertCSS({
        target: { tabId: details.tabId },
        files: ['emergency-block.css', 'lock.css']
      }).then(() => {
        return chrome.scripting.executeScript({
          target: { tabId: details.tabId },
          files: ['content.js']
        });
      }).catch(() => {});
    }, 1);
  }
});

function canInjectIntoUrl(url) {
  return !url.startsWith('chrome://') && 
         !url.startsWith('chrome-extension://') &&
         !url.startsWith('chrome-search://') &&
         !url.startsWith('edge://') &&
         !url.startsWith('moz-extension://') &&
         !url.startsWith('about:') &&
         !url.startsWith('data:');
}

// Handle tab updates with immediate injection
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' && canInjectIntoTab(tab)) {
    // Inject immediately when page starts loading
    chrome.scripting.insertCSS({
      target: { tabId: tabId },
      files: ['emergency-block.css', 'lock.css']
    }).then(() => {
      return chrome.scripting.executeScript({
        target: { tabId: tabId },
        files: ['content.js']
      });
    }).catch(() => {
      // Ignore errors
    });
  }
});

// Clean up lock state when tabs are closed
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.local.remove([`tabLocked_${tabId}`]);
});

// Handle messages from content scripts or popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('Background received message:', message.type);
  
  if (message.type === 'GET_TAB_INFO') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        sendResponse({
          tabId: tabs[0].id,
          url: tabs[0].url,
          title: tabs[0].title
        });
      } else {
        sendResponse({ error: 'No active tab found' });
      }
    });
    return true;
  }

  if (message.type === 'GET_CURRENT_TAB_ID') {
    console.log('GET_CURRENT_TAB_ID request from tab:', sender.tab?.id);
    if (sender.tab && sender.tab.id) {
      sendResponse({ tabId: sender.tab.id });
    } else {
      console.log('Could not determine tab ID from sender');
      sendResponse({ error: 'Could not determine tab ID' });
    }
    return true;
  }
  
  if (message.type === 'LOCK_ALL_TABS') {
    chrome.tabs.query({ currentWindow: true }, (tabs) => {
      let results = [];
      let completed = 0;
      
      tabs.forEach((tab) => {
        if (!canInjectIntoTab(tab)) {
          completed++;
          results.push({ tabId: tab.id, success: false, reason: 'restricted' });
          if (completed === tabs.length) {
            sendResponse({ results });
          }
          return;
        }
        
        chrome.tabs.sendMessage(tab.id, { type: 'LOCK_TAB' }, (response) => {
          completed++;
          results.push({
            tabId: tab.id,
            success: !chrome.runtime.lastError,
            error: chrome.runtime.lastError?.message
          });
          
          if (completed === tabs.length) {
            sendResponse({ results });
          }
        });
      });
    });
    return true;
  }

  return true;
});

// Show notification when extension is about to be disabled/removed
chrome.management.onDisabled.addListener((info) => {
  if (info.id === chrome.runtime.id) {
    // This extension is being disabled
    console.log("Tab Locker is being disabled - unlocking all tabs");
    
    // Immediately unlock all tabs
    chrome.tabs.query({}, (tabs) => {
      tabs.forEach((tab) => {
        chrome.tabs.sendMessage(tab.id, { type: "FORCE_UNLOCK_ON_REMOVAL" }, () => {
          // Ignore errors for tabs that can't receive messages
        });
      });
    });
  }
});

// Clean up on extension disable/uninstall
chrome.runtime.onSuspend.addListener(() => {
  console.log("Tab Locker Extension suspended");
  
  // Unlock all currently locked tabs before cleanup
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach((tab) => {
      chrome.tabs.sendMessage(tab.id, { type: "FORCE_UNLOCK_ON_REMOVAL" }, () => {
        // Ignore errors for tabs that can't receive messages
      });
    });
  });
  
  // Clean up all tab lock states
  chrome.storage.local.get(null, (items) => {
    const keysToRemove = Object.keys(items).filter(key => key.startsWith('tabLocked_'));
    if (keysToRemove.length > 0) {
      chrome.storage.local.remove(keysToRemove);
    }
  });
});

// Handle storage changes for debugging
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local') {
    for (let key in changes) {
      if (key === 'autoLockTime') {
        console.log(`Auto-lock time changed to: ${changes[key].newValue} minutes`);
      } else if (key.startsWith('tabLocked_')) {
        console.log(`Lock state changed for ${key}: ${changes[key].newValue}`);
      }
    }
  }
});

// Periodic cleanup of orphaned lock states
setInterval(() => {
  chrome.tabs.query({}, (tabs) => {
    const activeTabIds = new Set(tabs.map(tab => tab.id.toString()));
    
    chrome.storage.local.get(null, (items) => {
      const keysToRemove = [];
      
      for (const key in items) {
        if (key.startsWith('tabLocked_')) {
          const tabIdFromKey = key.replace('tabLocked_', '');
          // Remove lock states for tabs that no longer exist
          if (!activeTabIds.has(tabIdFromKey) && !tabIdFromKey.startsWith('fallback_')) {
            keysToRemove.push(key);
          }
        }
      }
      
      if (keysToRemove.length > 0) {
        console.log('Cleaning up orphaned lock states:', keysToRemove);
        chrome.storage.local.remove(keysToRemove);
      }
    });
  });
}, 60000); // Run every minute