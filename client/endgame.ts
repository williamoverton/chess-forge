const card = document.getElementById('ending')!;
const title = document.getElementById('ending-title')!;
const outcome = document.getElementById('ending-result')!;
const live = document.getElementById('ending-announcement')!;
const roomActions = document.getElementById('ending-room-actions')!;
const testActions = document.getElementById('ending-test-actions')!;
const motion = window.matchMedia('(prefers-reduced-motion: no-preference)');

function stopCelebration() {
  card.classList.remove('is-celebrating');
}

motion.addEventListener('change', stopCelebration);
card.addEventListener('animationend', event => {
  if (event.animationName === 'ending-sparks') stopCelebration();
});

export function showEnding(kind: 'room' | 'test', result: string | null, celebrate = false) {
  const heading = kind === 'room' ? 'Game complete' : 'Playtest complete';
  const text = result ?? 'No result was provided.';
  title.textContent = heading;
  outcome.textContent = text;
  roomActions.hidden = kind !== 'room';
  testActions.hidden = kind !== 'test';
  card.hidden = false;
  if (celebrate && motion.matches) card.classList.add('is-celebrating');
  const announcement = `${heading}. ${text}`;
  if (live.textContent !== announcement) live.textContent = announcement;
}

export function clearEnding() {
  stopCelebration();
  card.hidden = true;
  live.textContent = '';
}
