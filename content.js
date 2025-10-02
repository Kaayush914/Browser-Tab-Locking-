// CRITICAL: Immediate page blocking approach
(() => {
  'use strict';

  let tabId = null;
  let isTabLocked = false;
  let inactivityTimer = null;
  let activityListeners = [];
  let lockCheckComplete = false;
  let autoLockEnabled = false;
  let autoLockTime = 5; // minutes
  let failedAttempts = 0;
  let lockoutUntil = 0;

  // STEP 1: Don't apply emergency blocking by default - only when confirmed locked
  // This eliminates jittering on normal page loads

  async function hashPassword(password, salt) {
    const enc = new TextEncoder();
    
    // Import password as key material
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      enc.encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveBits"]
    );
    
    // Derive strong hash using PBKDF2 with 100,000 iterations
    const hashBuffer = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: enc.encode(salt),
        iterations: 100000,
        hash: "SHA-256"
      },
      keyMaterial,
      256
    );
    
    return Array.from(new Uint8Array(hashBuffer))
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");
  }

  // Get current tab ID
  async function getCurrentTabId() {
    return new Promise((resolve) => {
      if (chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ type: "GET_CURRENT_TAB_ID" }, (response) => {
          if (chrome.runtime.lastError) {
            resolve(`fallback_${window.location.href.slice(-20)}`);
          } else if (response && response.tabId) {
            resolve(response.tabId);
          } else {
            resolve(`fallback_${window.location.href.slice(-20)}`);
          }
        });
      } else {
        resolve(`fallback_${window.location.href.slice(-20)}`);
      }
    });
  }

  // STEP 2: Async verification and proper setup
  async function verifyLockStatus() {
    try {
      console.log('Starting lock verification...');
      
      // Get proper tab ID
      tabId = await getCurrentTabId();
      console.log('Got tab ID:', tabId);
      
      // Check storage properly
      const result = await new Promise((resolve) => {
        chrome.storage.local.get([`tabLocked_${tabId}`, 'hash', 'salt', 'autoLockEnabled', 'autoLockTime'], resolve);
      });

      const wasLocked = result[`tabLocked_${tabId}`] === true;
      const hasPassword = result.hash && result.salt;
      
      console.log('Lock check results:', { wasLocked, hasPassword, tabId });
      
      // Update auto-lock settings
      autoLockEnabled = result.autoLockEnabled === true;
      autoLockTime = result.autoLockTime || 5;
      
      console.log('Auto-lock settings loaded:', { autoLockEnabled, autoLockTime });

      lockCheckComplete = true;

      if (wasLocked && hasPassword) {
        // Confirmed locked - NOW apply emergency blocking and show lock screen
        console.log('Tab was locked, applying blocking and showing lock screen');
        if (document.documentElement) {
          document.documentElement.classList.add('tab-locked-emergency');
        }
        isTabLocked = true;
        hideAndMonitorTitle(); // Start title monitoring
        showLockScreen();
      } else {
        // Not locked - ensure no emergency blocking
        console.log('Tab not locked, ensuring no blocking');
        removeEmergencyBlocking();
        
        // Only start timer if auto-lock is enabled
        if (autoLockEnabled) {
          console.log('Auto-lock enabled, starting timer for', autoLockTime, 'minutes');
          startInactivityTimer();
        } else {
          console.log('Auto-lock disabled, not starting timer');
        }
      }
    } catch (error) {
      console.error('Lock verification failed:', error);
      // On error, ensure no blocking
      removeEmergencyBlocking();
      lockCheckComplete = true;
    }
  }

  // Remove emergency blocking
  function removeEmergencyBlocking() {
    if (document.documentElement) {
      document.documentElement.classList.remove('tab-locked-emergency');
    }
  }

  function showLockScreen() {
    console.log('Creating lock screen...');
    
    // Remove any existing lock screen
    const existing = document.getElementById("tab-lock-overlay");
    if (existing) {
      existing.remove();
    }

    // Create lock screen with simpler approach
    const overlay = document.createElement("div");
    overlay.id = "tab-lock-overlay";
    
    // Force all styles inline to ensure they work
    overlay.style.cssText = `
      position: fixed !important;
      top: 0 !important;
      left: 0 !important;
      width: 100vw !important;
      height: 100vh !important;
      background: rgba(0, 0, 0, 0.95) !important;
      display: flex !important;
      justify-content: center !important;
      align-items: center !important;
      z-index: 2147483647 !important;
      visibility: visible !important;
      opacity: 1 !important;
      font-family: Arial, sans-serif !important;
      color: white !important;
    `;

    // Create the lock box HTML
    overlay.innerHTML = `
      <div id="tab-lock-box" style="
        text-align: center !important;
        background: #1a1a1a !important;
        padding: 40px !important;
        border-radius: 16px !important;
        max-width: 400px !important;
        width: 90% !important;
        visibility: visible !important;
        opacity: 1 !important;
        box-shadow: 0 0 50px rgba(255,255,255,0.1) !important;
      ">
        <h2 style="
          color: white !important; 
          margin-bottom: 30px !important; 
          font-size: 24px !important;
          visibility: visible !important; 
          opacity: 1 !important;
        ">🔒 Tab Locked</h2>
        <input type="password" id="unlockPassword" placeholder="Enter password" style="
          width: 100% !important;
          padding: 15px !important;
          margin: 20px 0 !important;
          border: 2px solid #444 !important;
          border-radius: 8px !important;
          background: #333 !important;
          color: white !important;
          font-size: 16px !important;
          box-sizing: border-box !important;
          visibility: visible !important;
          opacity: 1 !important;
          outline: none !important;
        ">
        <button id="unlockBtn" style="
          width: 100% !important;
          padding: 15px !important;
          margin: 20px 0 !important;
          border: none !important;
          border-radius: 8px !important;
          background: #007bff !important;
          color: white !important;
          font-size: 16px !important;
          font-weight: bold !important;
          cursor: pointer !important;
          visibility: visible !important;
          opacity: 1 !important;
        ">Unlock</button>
        <p id="unlockStatus" style="
          color: #ff6b6b !important;
          margin-top: 20px !important;
          visibility: visible !important;
          opacity: 1 !important;
          font-size: 14px !important;
        "></p>
      </div>
    `;

    // Add to document
    document.documentElement.appendChild(overlay);

    console.log('Lock screen created and added to document');

    // Add event listeners
    const unlockBtn = document.getElementById("unlockBtn");
    const passwordField = document.getElementById("unlockPassword");
    
    if (unlockBtn) {
      unlockBtn.addEventListener("click", verifyAndUnlock);
    }
    
    if (passwordField) {
      passwordField.addEventListener("keydown", (e) => {
        if (e.key === "Enter") verifyAndUnlock();
      });
      
      // Focus the password field
      setTimeout(() => {
        passwordField.focus();
        console.log('Password field focused');
      }, 100);
    }

    // IMPORTANT: Clear any active timer when locked
    stopInactivityTimer();
  }

  async function verifyAndUnlock() {
    const input = document.getElementById("unlockPassword");
    const statusElement = document.getElementById("unlockStatus");
    
    // Check if currently in lockout
    if (lockoutUntil > Date.now()) {
      const remainingSeconds = Math.ceil((lockoutUntil - Date.now()) / 1000);
      if (statusElement) {
        statusElement.textContent = `Too many failed attempts. Wait ${remainingSeconds}s`;
      }
      return;
    }
    
    if (!input || !input.value.trim()) {
      if (statusElement) statusElement.textContent = "Please enter a password!";
      return;
    }

    try {
      statusElement.textContent = "Verifying...";
      
      const result = await new Promise((resolve) => {
        chrome.storage.local.get(["hash", "salt"], resolve);
      });

      const inputHash = await hashPassword(input.value.trim(), result.salt || "");
      
      if (inputHash === result.hash) {
        // Successful unlock - reset failed attempts
        failedAttempts = 0;
        lockoutUntil = 0;
        
        // Unlock successful
        const overlay = document.getElementById("tab-lock-overlay");
        if (overlay) overlay.remove();
        
        // Remove emergency blocking
        removeEmergencyBlocking();
        
        // Stop title monitoring and restore original title
        stopTitleMonitoring();
        
        isTabLocked = false;
        
        // Clear lock state
        if (tabId) {
          chrome.storage.local.remove([`tabLocked_${tabId}`]);
        }
        
        // IMPORTANT: Only restart timer if auto-lock is enabled
        if (autoLockEnabled) {
          startInactivityTimer();
        }
        
      } else {
        // Failed attempt
        failedAttempts++;
        
        if (failedAttempts >= 5) {
          // Lock out for 30 seconds after 5 failed attempts
          lockoutUntil = Date.now() + 30000;
          if (statusElement) {
            statusElement.textContent = "Too many failed attempts! Wait 30 seconds";
          }
          
          // Start countdown timer
          const countdownInterval = setInterval(() => {
            const remaining = Math.ceil((lockoutUntil - Date.now()) / 1000);
            if (remaining <= 0) {
              clearInterval(countdownInterval);
              failedAttempts = 0;
              if (statusElement) statusElement.textContent = "";
            } else {
              if (statusElement) {
                statusElement.textContent = `Locked out. Wait ${remaining}s`;
              }
            }
          }, 1000);
        } else {
          const attemptsLeft = 5 - failedAttempts;
          if (statusElement) {
            statusElement.textContent = `Wrong password! ${attemptsLeft} attempts left`;
          }
        }
        
        input.value = "";
        input.focus();
      }
    } catch (error) {
      console.error("Error during unlock:", error);
      if (statusElement) statusElement.textContent = "Error occurred!";
    }
  }

  // IMPROVED INACTIVITY TIMER FUNCTIONS
  function startInactivityTimer() {
    // Don't start timer if tab is locked or auto-lock is disabled
    if (isTabLocked || !autoLockEnabled) {
      console.log('Not starting timer - locked:', isTabLocked, 'autoLock enabled:', autoLockEnabled);
      return;
    }
    
    console.log('Starting inactivity timer for', autoLockTime, 'minutes');
    
    // CRITICAL: Clear any existing timer and listeners first
    stopInactivityTimer();
    
    // Add activity listeners
    addActivityListeners();
    
    // Start the timer
    resetInactivityTimer();
  }

  function stopInactivityTimer() {
    console.log('Stopping inactivity timer');
    if (inactivityTimer) {
      clearTimeout(inactivityTimer);
      inactivityTimer = null;
    }
    removeActivityListeners();
  }

  function resetInactivityTimer() {
    // Don't reset if locked or auto-lock disabled
    if (isTabLocked || !autoLockEnabled) {
      return;
    }
    
    // Clear existing timer
    if (inactivityTimer) {
      clearTimeout(inactivityTimer);
      inactivityTimer = null;
    }
    
    const timeoutMs = autoLockTime * 60 * 1000;
    
    // Only log occasionally to reduce console spam
    if (!window._lastTimerLog || Date.now() - window._lastTimerLog > 5000) {
      console.log('Timer reset - will lock at:', new Date(Date.now() + timeoutMs).toLocaleTimeString());
      window._lastTimerLog = Date.now();
    }
    
    // Set new timer
    inactivityTimer = setTimeout(() => {
      console.log('Timer fired! Checking conditions...');
      console.log('Document hidden:', document.hidden);
      console.log('Tab locked:', isTabLocked);
      console.log('Auto-lock enabled:', autoLockEnabled);
      
      // Double-check conditions before locking
      if (!document.hidden && !isTabLocked && autoLockEnabled) {
        console.log('All conditions met - auto-locking tab now');
        lockTab();
      } else {
        console.log('Conditions not met - not locking');
      }
    }, timeoutMs);
  }

  function addActivityListeners() {
    // Remove existing listeners first
    removeActivityListeners();
    
    const events = ["mousemove", "keydown", "click", "scroll", "wheel", "touchstart", "touchmove"];
    
    console.log('Adding activity listeners for events:', events);
    
    // Debounce timer resets to avoid excessive calls
    let debounceTimer = null;
    
    events.forEach(event => {
      const listener = () => {
        if (!isTabLocked && autoLockEnabled) {
          // Clear existing debounce timer
          if (debounceTimer) {
            clearTimeout(debounceTimer);
          }
          
          // Only reset timer after 500ms of last activity
          // This prevents thousands of resets from continuous mouse movement
          debounceTimer = setTimeout(() => {
            console.log('Activity detected (debounced) - resetting timer');
            resetInactivityTimer();
            debounceTimer = null;
          }, 500);
        }
      };
      
      window.addEventListener(event, listener, { passive: true });
      activityListeners.push({ event, listener });
    });
    
    console.log('Added', activityListeners.length, 'activity listeners');
  }

  function removeActivityListeners() {
    console.log('Removing', activityListeners.length, 'activity listeners');
    activityListeners.forEach(({ event, listener }) => {
      window.removeEventListener(event, listener);
    });
    activityListeners = [];
  }

  function lockTab() {
    console.log('Locking tab');
    isTabLocked = true;
    
    // Apply emergency blocking
    if (document.documentElement) {
      document.documentElement.classList.add('tab-locked-emergency');
    }
    
    // Hide page title for privacy and monitor changes
    hideAndMonitorTitle();
    
    // Store lock state
    if (tabId) {
      chrome.storage.local.set({ [`tabLocked_${tabId}`]: true });
    }
    
    // Show lock screen (this will also stop the timer)
    showLockScreen();
  }

  // Function to hide title and prevent it from changing
  function hideAndMonitorTitle() {
    if (document.title && document.title !== "Secure Tab") {
      // Store original title if not already stored
      if (!window._originalTitle) {
        window._originalTitle = document.title;
      }
      document.title = "Secure Tab";
    }
    
    // Monitor title changes and override them
    if (!window._titleObserver && isTabLocked) {
      const observer = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
          if (mutation.type === 'childList' && isTabLocked) {
            // Title might have changed, force it back
            if (document.title !== "Secure Tab") {
              document.title = "Secure Tab";
            }
          }
        });
      });
      
      // Observe changes to the title element
      const titleElement = document.querySelector('title');
      if (titleElement) {
        observer.observe(titleElement, { childList: true, characterData: true });
        window._titleObserver = observer;
      }
      
      // Also use direct property monitoring
      window._titleInterval = setInterval(() => {
        if (isTabLocked && document.title !== "Secure Tab") {
          document.title = "Secure Tab";
        }
      }, 100);
    }
  }

  // Function to stop monitoring and restore title
  function stopTitleMonitoring() {
    if (window._titleObserver) {
      window._titleObserver.disconnect();
      delete window._titleObserver;
    }
    
    if (window._titleInterval) {
      clearInterval(window._titleInterval);
      delete window._titleInterval;
    }
    
    // Restore original title
    if (window._originalTitle) {
      document.title = window._originalTitle;
      delete window._originalTitle;
    }
  }

  // Handle visibility changes (tab switching)
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      // Tab is hidden - pause timer
      if (inactivityTimer) {
        clearTimeout(inactivityTimer);
      }
    } else {
      // Tab is visible - resume timer if conditions are met
      if (!isTabLocked && autoLockEnabled && lockCheckComplete) {
        resetInactivityTimer();
      }
    }
  });

  // Prevent all interactions while emergency blocking is active
  function preventInteraction(e) {
    if (document.documentElement.classList.contains('tab-locked-emergency')) {
      // Allow only interactions with lock screen
      if (!e.target.closest('#tab-lock-overlay')) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        return false;
      }
    }
  }

  // Add interaction prevention
  ['click', 'mousedown', 'keydown', 'submit', 'focus'].forEach(eventType => {
    document.addEventListener(eventType, preventInteraction, { capture: true });
  });

  // Message listener
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message && message.type === "LOCK_TAB") {
      console.log('LOCK_TAB message received for tab:', tabId, 'URL:', window.location.href);
      lockTab();
      sendResponse({ ok: true });
    } else if (message && message.type === "CHECK_LOCK_STATUS") {
      sendResponse({ 
        isLocked: isTabLocked,
        emergencyBlocked: document.documentElement.classList.contains('tab-locked-emergency'),
        autoLockEnabled: autoLockEnabled,
        autoLockTime: autoLockTime,
        timerActive: inactivityTimer !== null,
        timerId: inactivityTimer
      });
    } else if (message && message.type === "AUTO_LOCK_SETTINGS_CHANGED") {
      // Handle auto-lock settings change
      const wasEnabled = autoLockEnabled;
      const oldTime = autoLockTime;
      
      autoLockEnabled = message.enabled;
      autoLockTime = message.minutes;
      
      console.log('Auto-lock settings changed:');
      console.log('  Enabled:', wasEnabled, '->', autoLockEnabled);
      console.log('  Time:', oldTime, 'min ->', autoLockTime, 'min');
      
      if (autoLockEnabled && !wasEnabled && !isTabLocked) {
        // Auto-lock was just enabled - start timer
        console.log('Auto-lock enabled - starting timer');
        startInactivityTimer();
      } else if (!autoLockEnabled && wasEnabled) {
        // Auto-lock was just disabled - stop timer
        console.log('Auto-lock disabled - stopping timer');
        stopInactivityTimer();
      } else if (autoLockEnabled && wasEnabled && !isTabLocked && (oldTime !== autoLockTime)) {
        // Time setting changed - restart timer with new time
        console.log('Auto-lock time changed - restarting timer with new time');
        startInactivityTimer();
      }
      
      sendResponse({ ok: true });
    } else if (message && message.type === "FORCE_UNLOCK_ON_REMOVAL") {
      // Extension is being removed/disabled - force unlock this tab
      console.log('Extension being removed - force unlocking tab');
      
      const overlay = document.getElementById("tab-lock-overlay");
      if (overlay) overlay.remove();
      
      removeEmergencyBlocking();
      
      // Stop title monitoring and restore original title
      stopTitleMonitoring();
      
      isTabLocked = false;
      stopInactivityTimer();
      
      // Clear lock state
      if (tabId) {
        chrome.storage.local.remove([`tabLocked_${tabId}`]);
      }
      
      sendResponse({ ok: true });
    }
    return true;
  });

  // STEP 3: Start the verification process
  setTimeout(verifyLockStatus, 10);

  // Failsafe: Remove emergency blocking after 5 seconds if verification hasn't completed
  setTimeout(() => {
    if (!lockCheckComplete && !isTabLocked) {
      console.log('Emergency failsafe: removing blocking after timeout');
      removeEmergencyBlocking();
      lockCheckComplete = true;
      // Don't auto-start timer in failsafe - wait for settings
    }
  }, 5000);

})();