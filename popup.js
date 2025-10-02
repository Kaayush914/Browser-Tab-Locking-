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
      iterations: 100000, // Slow down brute force attacks
      hash: "SHA-256"
    },
    keyMaterial,
    256 // 256-bit output
  );
  
  return Array.from(new Uint8Array(hashBuffer))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

// Generate cryptographically secure 128-bit salt
function generateSalt() {
  const saltArray = crypto.getRandomValues(new Uint8Array(16)); // 128-bit salt
  return Array.from(saltArray)
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

// Helper function to show status messages
function showStatus(message, type = 'info') {
  const statusEl = document.getElementById("status");
  statusEl.textContent = message;
  statusEl.className = `status-${type}`;
  statusEl.style.display = 'block';
  
  // Auto-hide after 3 seconds
  setTimeout(() => {
    statusEl.style.display = 'none';
    statusEl.className = '';
  }, 3000);
}

// Initialize UI based on whether a password is set
chrome.storage.local.get(["hash", "salt", "autoLockTime", "autoLockEnabled"], (result) => {
  const hasPassword = result.hash && result.salt;
  
  document.getElementById("set-password").style.display = hasPassword ? "none" : "block";
  document.getElementById("actions").style.display = hasPassword ? "block" : "none";
  
  if (typeof result.autoLockTime === "number") {
    document.getElementById("autoLockTime").value = result.autoLockTime;
  }
  
  // Set auto-lock enabled state (default to false for better user control)
  const autoLockEnabled = result.autoLockEnabled === true;
  document.getElementById("autoLockEnabled").checked = autoLockEnabled;
  
  // Update settings visibility
  const settings = document.getElementById("autoLockSettings");
  if (settings) {
    settings.classList.toggle("enabled", autoLockEnabled);
  }
  
  // Display current tab information
  if (hasPassword) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        const tab = tabs[0];
        const tabTitle = document.getElementById("tabTitle");
        if (tabTitle) {
          tabTitle.textContent = `${tab.title || 'Untitled'} (ID: ${tab.id})`;
          tabTitle.title = tab.url; // Show URL on hover
        }
      }
    });
  }
});

// Password strength checker
function checkPasswordStrength(password) {
  const strengthIndicator = document.getElementById("passwordStrength");
  if (!strengthIndicator) return;
  
  if (password.length === 0) {
    strengthIndicator.textContent = "";
    strengthIndicator.style.color = "";
    return;
  }
  
  let strength = 0;
  const checks = {
    length: password.length >= 8,
    uppercase: /[A-Z]/.test(password),
    lowercase: /[a-z]/.test(password),
    numbers: /\d/.test(password),
    special: /[!@#$%^&*(),.?":{}|<>]/.test(password)
  };
  
  strength += checks.length ? 20 : 0;
  strength += checks.uppercase ? 20 : 0;
  strength += checks.lowercase ? 20 : 0;
  strength += checks.numbers ? 20 : 0;
  strength += checks.special ? 20 : 0;
  
  if (password.length >= 12) strength += 10;
  if (password.length >= 16) strength += 10;
  
  let text = "";
  let color = "";
  
  if (strength < 40) {
    text = "Weak";
    color = "#dc3545";
  } else if (strength < 60) {
    text = "Fair";
    color = "#ffc107";
  } else if (strength < 80) {
    text = "Good";
    color = "#17a2b8";
  } else {
    text = "Strong";
    color = "#28a745";
  }
  
  strengthIndicator.textContent = `Password Strength: ${text}`;
  strengthIndicator.style.color = color;
  strengthIndicator.style.fontWeight = "bold";
}

// Add password strength checker to input
document.getElementById("newPassword")?.addEventListener("input", (e) => {
  checkPasswordStrength(e.target.value);
});

// Save new password (salted hash)
document.getElementById("savePassword")?.addEventListener("click", async () => {
  const newPassword = document.getElementById("newPassword").value.trim();
  
  if (!newPassword) {
    showStatus("Please enter a password!", 'error');
    return;
  }
  
  if (newPassword.length < 8) {
    showStatus("Password must be at least 8 characters!", 'error');
    return;
  }
  
  // Check password strength
  const hasUpperCase = /[A-Z]/.test(newPassword);
  const hasLowerCase = /[a-z]/.test(newPassword);
  const hasNumbers = /\d/.test(newPassword);
  const hasSpecialChar = /[!@#$%^&*(),.?":{}|<>]/.test(newPassword);
  
  if (!hasUpperCase || !hasLowerCase || !hasNumbers) {
    showStatus("Password must contain uppercase, lowercase, and numbers!", 'error');
    return;
  }

  try {
    showStatus("Securing password...", 'info');
    
    const salt = generateSalt(); // 128-bit cryptographic salt
    const hash = await hashPassword(newPassword, salt);
    
    // Also store timestamp for password age tracking
    const passwordCreatedAt = Date.now();

    chrome.storage.local.set({ hash, salt, passwordCreatedAt }, () => {
      if (chrome.runtime.lastError) {
        showStatus("Error saving password!", 'error');
        return;
      }
      
      showStatus("Password secured successfully!", 'success');
      document.getElementById("newPassword").value = "";
      
      setTimeout(() => {
        document.getElementById("set-password").style.display = "none";
        document.getElementById("actions").style.display = "block";
      }, 1000);
    });
  } catch (error) {
    console.error("Error saving password:", error);
    showStatus("Error occurred while saving!", 'error');
  }
});

// Helper to send a message to a tab and ensure content script is present
async function sendLockMessage(tabId) {
  console.log('Sending lock message to tab ID:', tabId);
  
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, { type: "LOCK_TAB" }, (response) => {
        if (chrome.runtime.lastError) {
          console.log('Content script not loaded, injecting...');
          // Try injecting content script, then retry
          chrome.scripting.executeScript({
            target: { tabId },
            files: ["content.js"]
          }, () => {
            if (chrome.runtime.lastError) {
              console.error('Failed to inject script:', chrome.runtime.lastError.message);
              resolve({ 
                ok: false, 
                error: chrome.runtime.lastError.message 
              });
            } else {
              // Also inject CSS
              chrome.scripting.insertCSS({
                target: { tabId },
                files: ["emergency-block.css", "lock.css"]
              }, () => {
                console.log('CSS injected, retrying lock message...');
                // Retry sending the lock message
                chrome.tabs.sendMessage(tabId, { type: "LOCK_TAB" }, (response2) => {
                  if (chrome.runtime.lastError) {
                    console.error('Failed to send message after injection:', chrome.runtime.lastError.message);
                    resolve({ 
                      ok: false, 
                      error: chrome.runtime.lastError.message 
                    });
                  } else {
                    console.log('Lock message sent successfully after injection');
                    resolve({ ok: true });
                  }
                });
              });
            }
          });
        } else {
          console.log('Lock message sent successfully');
          resolve({ ok: true });
        }
      });
    } catch (error) {
      console.error('Exception while sending lock message:', error);
      resolve({ ok: false, error: error.message });
    }
  });
}

// Lock the current tab
document.getElementById("lockTab")?.addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    
    if (!tab) {
      showStatus("❌ Cannot find active tab!", 'error');
      return;
    }
    
    // Check if it's a restricted URL
    if (tab.url.startsWith('chrome://') || 
        tab.url.startsWith('chrome-extension://') ||
        tab.url.startsWith('edge://') ||
        tab.url.startsWith('moz-extension://')) {
      showStatus("⚠️ Cannot lock system pages!", 'error');
      return;
    }
    
    const result = await sendLockMessage(tab.id);
    
    if (result.ok) {
      showStatus("🔒 Tab locked successfully!", 'success');
    } else {
      showStatus(`❌ Failed to lock: ${result.error}`, 'error');
    }
  } catch (error) {
    console.error("Error locking tab:", error);
    showStatus("❌ Error occurred while locking!", 'error');
  }
});

// Lock ALL tabs in current window
document.getElementById("lockAllTabs")?.addEventListener("click", async () => {
  try {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    let lockedCount = 0;
    let failedCount = 0;
    
    for (const tab of tabs) {
      // Skip restricted URLs
      if (tab.url.startsWith('chrome://') || 
          tab.url.startsWith('chrome-extension://') ||
          tab.url.startsWith('edge://') ||
          tab.url.startsWith('moz-extension://')) {
        failedCount++;
        continue;
      }
      
      const result = await sendLockMessage(tab.id);
      if (result.ok) {
        lockedCount++;
      } else {
        failedCount++;
      }
    }
    
    if (failedCount === 0) {
      showStatus(`🔒 All ${lockedCount} tabs locked!`, 'success');
    } else {
      showStatus(`🔒 ${lockedCount} tabs locked, ${failedCount} skipped`, 'info');
    }
  } catch (error) {
    console.error("Error locking all tabs:", error);
    showStatus("❌ Error occurred while locking tabs!", 'error');
  }
});

// Save auto-lock time
document.getElementById("saveAutoLock")?.addEventListener("click", () => {
  const minutes = parseInt(document.getElementById("autoLockTime").value, 10);
  const enabled = document.getElementById("autoLockEnabled").checked;
  
  if (enabled && (!minutes || minutes < 1 || minutes > 120)) {
    showStatus("❌ Please enter a valid time (1-120 minutes)!", 'error');
    return;
  }
  
  chrome.storage.local.set({ 
    autoLockTime: minutes || 5, 
    autoLockEnabled: enabled 
  }, () => {
    if (chrome.runtime.lastError) {
      showStatus("❌ Error saving auto-lock settings!", 'error');
    } else {
      if (enabled) {
        showStatus(`✅ Auto-lock enabled for ${minutes} minutes`, 'success');
      } else {
        showStatus("✅ Auto-lock disabled", 'success');
      }
      
      // Notify all tabs about the setting change
      chrome.tabs.query({}, (tabs) => {
        tabs.forEach((tab) => {
          chrome.tabs.sendMessage(tab.id, { 
            type: "AUTO_LOCK_SETTINGS_CHANGED", 
            enabled: enabled,
            minutes: minutes 
          }, () => {
            // Ignore errors for tabs that can't receive messages
          });
        });
      });
    }
  });
});

// Handle auto-lock toggle
document.getElementById("autoLockEnabled")?.addEventListener("change", (e) => {
  const settings = document.getElementById("autoLockSettings");
  if (settings) {
    settings.classList.toggle("enabled", e.target.checked);
  }
});

// Reset password functionality
document.getElementById("resetPassword")?.addEventListener("click", () => {
  document.getElementById("actions").style.display = "none";
  document.getElementById("reset-password-confirm").style.display = "block";
  document.getElementById("currentPassword").focus();
});

document.getElementById("cancelReset")?.addEventListener("click", () => {
  document.getElementById("reset-password-confirm").style.display = "none";
  document.getElementById("actions").style.display = "block";
  
  // Clear input fields
  document.getElementById("currentPassword").value = "";
  document.getElementById("resetNewPassword").value = "";
});

document.getElementById("confirmReset")?.addEventListener("click", async () => {
  const currentPassword = document.getElementById("currentPassword").value.trim();
  const newPassword = document.getElementById("resetNewPassword").value.trim();
  
  if (!currentPassword) {
    showStatus("Please enter your current password!", 'error');
    return;
  }
  
  if (!newPassword) {
    showStatus("Please enter a new password!", 'error');
    return;
  }
  
  if (newPassword.length < 8) {
    showStatus("New password must be at least 8 characters!", 'error');
    return;
  }
  
  // Check password strength
  const hasUpperCase = /[A-Z]/.test(newPassword);
  const hasLowerCase = /[a-z]/.test(newPassword);
  const hasNumbers = /\d/.test(newPassword);
  
  if (!hasUpperCase || !hasLowerCase || !hasNumbers) {
    showStatus("Password must contain uppercase, lowercase, and numbers!", 'error');
    return;
  }
  
  try {
    showStatus("Verifying...", 'info');
    
    // Verify current password
    const result = await new Promise((resolve) => {
      chrome.storage.local.get(["hash", "salt"], resolve);
    });
    
    const currentHash = await hashPassword(currentPassword, result.salt || "");
    
    if (currentHash !== result.hash) {
      showStatus("Current password is incorrect!", 'error');
      document.getElementById("currentPassword").value = "";
      document.getElementById("currentPassword").focus();
      return;
    }
    
    showStatus("Securing new password...", 'info');
    
    // Save new password
    const newSalt = generateSalt();
    const newHash = await hashPassword(newPassword, newSalt);
    const passwordCreatedAt = Date.now();
    
    chrome.storage.local.set({ hash: newHash, salt: newSalt, passwordCreatedAt }, () => {
      if (chrome.runtime.lastError) {
        showStatus("Error saving new password!", 'error');
        return;
      }
      
      showStatus("Password reset successfully!", 'success');
      
      // Clear fields and go back to actions
      document.getElementById("currentPassword").value = "";
      document.getElementById("resetNewPassword").value = "";
      document.getElementById("reset-password-confirm").style.display = "none";
      document.getElementById("actions").style.display = "block";
    });
    
  } catch (error) {
    console.error("Error resetting password:", error);
    showStatus("Error occurred during reset!", 'error');
  }
});

// Allow Enter key to trigger buttons
document.getElementById("newPassword")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    document.getElementById("savePassword").click();
  }
});

document.getElementById("resetNewPassword")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    document.getElementById("confirmReset").click();
  }
});

document.getElementById("currentPassword")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    document.getElementById("resetNewPassword").focus();
  }
});