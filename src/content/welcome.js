function t(k) {
  if (window.hsI18n) return window.hsI18n.t(k)
  try {
    return chrome.i18n.getMessage(k) || k
  } catch {
    return k
  }
}
;(async () => {
  if (window.hsI18n) await window.hsI18n.init()
  document.documentElement.dir = window.hsI18n ? window.hsI18n.bidiDir() : t('@@bidi_dir')
  if (window.hsI18n) {
    window.hsI18n.hydrate(document)
  } else {
    for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n) || el.textContent
  }
  document.title = t('welcome_title')
})()

// close: window.close() works when the page was script-opened; a tab the browser opened for an install may
// refuse it, so if the page is still here a moment later, the tab is removed by id
const api = typeof browser !== 'undefined' && browser.tabs ? browser : chrome
function closeMe() {
  window.close()
  setTimeout(async () => {
    try {
      const tab = await api.tabs.getCurrent()
      if (tab?.id != null) await api.tabs.remove(tab.id)
    } catch {}
  }, 150)
}
const closeBtn = document.getElementById('hs-close-btn')
closeBtn?.addEventListener('click', closeMe)
// the button holds focus from the start; Enter and Esc close from anywhere
closeBtn?.focus()
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' && e.key !== 'Enter') return
  e.preventDefault() // Enter on the focused button would click it a second time
  closeMe()
})
