const menuToggle = document.querySelector('.menu-toggle');
const navigation = document.querySelector('.navigation');

function closeMenu() {
  menuToggle.setAttribute('aria-expanded', 'false');
  menuToggle.setAttribute('aria-label', '메뉴 열기');
  navigation.classList.remove('is-open');
}

menuToggle.addEventListener('click', () => {
  const open = menuToggle.getAttribute('aria-expanded') !== 'true';
  menuToggle.setAttribute('aria-expanded', String(open));
  menuToggle.setAttribute('aria-label', open ? '메뉴 닫기' : '메뉴 열기');
  navigation.classList.toggle('is-open', open);
});

navigation.querySelectorAll('a').forEach(link => link.addEventListener('click', closeMenu));
document.addEventListener('click', event => {
  if (!navigation.contains(event.target) && !menuToggle.contains(event.target)) closeMenu();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
    closeMenu();
    menuToggle.focus();
  }
});
const desktopMedia = window.matchMedia('(min-width: 801px)');
desktopMedia.addEventListener('change', event => { if (event.matches) closeMenu(); });

const presentationVideo = document.getElementById('presentation-video');
let pendingChapter = null;
presentationVideo.addEventListener('loadedmetadata', () => {
  if (pendingChapter !== null) {
    presentationVideo.currentTime = pendingChapter;
    pendingChapter = null;
  }
});
document.querySelectorAll('.presentation-script [data-start]').forEach(button => {
  button.addEventListener('click', () => {
    const start = Number(button.dataset.start);
    if (presentationVideo.readyState === HTMLMediaElement.HAVE_NOTHING) {
      pendingChapter = start;
    } else {
      presentationVideo.currentTime = start;
    }
    presentationVideo.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    presentationVideo.play().catch(() => presentationVideo.focus());
  });
});

function setupCameraQuestions() {
  const text = document.getElementById('question-text');
  const copy = document.getElementById('copy-question');
  if (!text || !copy) return;

  const label = copy.querySelector('span');
  const feedback = document.getElementById('question-feedback');
  const buttons = document.querySelectorAll('.question-options [data-topic]');
  const initialLabel = label.textContent;
  const initialNote = feedback.textContent;
  const phrases = {
    kit: text.textContent,
    battery: '안녕하세요! 배터리를 완전히 충전하면 보통 사진을 몇 장 정도 찍을 수 있나요?',
    condition: '안녕하세요! 전원을 켜고 줌과 플래시를 사용해 사진을 찍는 모습을 짧은 영상으로 보여 주실 수 있나요?'
  };
  let resetTimer;
  let version = 0;

  function resetFeedback() {
    clearTimeout(resetTimer);
    label.textContent = initialLabel;
    feedback.textContent = initialNote;
  }

  buttons.forEach(button => button.addEventListener('click', () => {
    version++;
    resetFeedback();
    buttons.forEach(other => other.setAttribute('aria-pressed', String(other === button)));
    text.textContent = phrases[button.dataset.topic];
  }));

  copy.addEventListener('click', async () => {
    // Clipboard permission can resolve after the visitor selects a different question.
    const request = ++version;
    resetFeedback();
    try {
      await navigator.clipboard.writeText(text.textContent);
      if (request !== version) return;
      label.textContent = '복사 완료';
      feedback.textContent = '장터 채팅창에 붙여넣어 보세요.';
      resetTimer = setTimeout(resetFeedback, 3200);
    } catch {
      if (request !== version) return;
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(text);
      selection.removeAllRanges();
      selection.addRange(range);
      feedback.textContent = '선택된 질문을 직접 복사해 주세요.';
    }
  });
}

setupCameraQuestions();

const tabs = [...document.querySelectorAll('[role="tab"]')];
function selectStep(selectedTab, moveFocus = false) {
  tabs.forEach(tab => {
    const selected = tab === selectedTab;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
  });
  if (moveFocus) selectedTab.focus();
}

tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectStep(tab));
  tab.addEventListener('keydown', event => {
    let next;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    if (next !== undefined) {
      event.preventDefault();
      selectStep(tabs[next], true);
    }
  });
});
