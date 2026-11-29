const form = document.querySelector('#contact-form');
const submit = document.querySelector('#contact-submit');
const notice = document.querySelector('#contact-status');
const receipt = document.querySelector('#contact-receipt');
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
document.querySelector('#contact-preview').hidden = !local;
submit.textContent = local ? '메일 본문 미리보기' : '문의 보내기';
submit.disabled = false;
let requestId;

form.addEventListener('input', () => {
  requestId = undefined;
  receipt.hidden = true;
  notice.textContent = '';
  form.elements.message.setCustomValidity('');
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled) return;
  if (!form.elements.message.value.trim()) {
    form.elements.message.setCustomValidity('문의 내용을 입력해 주세요.');
    form.reportValidity();
    return;
  }
  const payload = Object.fromEntries(new FormData(form));
  requestId ??= crypto.randomUUID();
  submit.disabled = true;
  for (const field of [form.elements.message, form.elements.replyEmail, form.elements.source]) field.disabled = true;
  receipt.hidden = true;
  notice.textContent = local ? '본문을 준비하고 있어요.' : '문의를 보내고 있어요.';
  try {
    const response = await fetch(form.action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, id: requestId })
    });
    const result = await response.json();
    if (!response.ok) {
      notice.textContent = response.status === 400 ? '문의 내용과 이메일 형식을 확인해 주세요.' :
        '지금은 접수를 확인할 수 없어요. 입력한 내용을 유지했으니 잠시 후 다시 시도해 주세요.';
      return;
    }
    if (local && result.status === 'preview') {
      receipt.textContent = result.body;
      receipt.hidden = false;
      notice.textContent = '미리보기 완료 · 실제 메일 발송 0건';
    } else if (!local && result.status === 'sent') {
      form.reset();
      requestId = undefined;
      notice.textContent = '문의를 보냈어요.';
    } else {
      throw new Error('Unexpected response');
    }
  } catch {
    notice.textContent = '접수 결과를 확인할 수 없어요. 잠시 후 같은 내용으로 다시 시도해 주세요.';
  } finally {
    for (const field of [form.elements.message, form.elements.replyEmail, form.elements.source]) field.disabled = false;
    submit.disabled = false;
  }
});
