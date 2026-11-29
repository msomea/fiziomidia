/*
Idle session expiry — logs the user out after 10 minutes of no
activity (mouse, keyboard, touch, scroll). Only applies while a
session exists (accessToken in localStorage); guests are unaffected.
*/

const IDLE_LIMIT_MS = 10 * 60 * 1000; // 10 minutes
const EVENTS = ["mousemove", "mousedown", "keydown", "touchstart", "scroll", "click"];

let timer = null;
let lastActivity = Date.now();
let initialized = false;

const clearAuthStorage = () => {
  localStorage.removeItem("accessToken");
  localStorage.removeItem("refreshToken");
  localStorage.removeItem("user");
  localStorage.removeItem("ai_guest_token");
};

const hasSession = () => !!localStorage.getItem("accessToken");

const expire = () => {
  if (!hasSession()) return;
  clearAuthStorage();
  window.location.assign("/login");
};

const arm = () => {
  clearTimeout(timer);
  timer = setTimeout(expire, IDLE_LIMIT_MS);
};

const onActivity = () => {
  lastActivity = Date.now();
  // Only track while a session exists — avoids waking the timer for guests
  if (hasSession()) arm();
};

export const initIdleTimeout = () => {
  if (initialized) return;
  initialized = true;
  EVENTS.forEach((e) => window.addEventListener(e, onActivity, { passive: true }));
  // Re-arm on visibility change so a hidden tab doesn't expire mid-read
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && hasSession()) {
      if (Date.now() - lastActivity >= IDLE_LIMIT_MS) expire();
      else arm();
    }
  });
  arm();
};
