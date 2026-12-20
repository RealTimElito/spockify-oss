// Progressive enhancement: the component explanations remain usable as native
// <details> elements when scripting is disabled.
const details = [...document.querySelectorAll('.explorer-details details')];
const links = [...document.querySelectorAll('.explorer-map a[href^="#component-"]')];

function markCurrent(opened) {
  for (const link of links) {
    if (opened && link.getAttribute('href') === `#${opened.id}`) {
      link.setAttribute('aria-current', 'location');
    } else {
      link.removeAttribute('aria-current');
    }
  }
}

function openComponent(target, focus = false) {
  for (const detail of details) detail.open = detail === target;
  markCurrent(target);
  if (focus) {
    target.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    target.querySelector('summary')?.focus();
  }
}

for (const link of links) {
  link.addEventListener('click', (event) => {
    const target = document.getElementById(link.hash.slice(1));
    if (!(target instanceof HTMLDetailsElement)) return;
    event.preventDefault();
    openComponent(target, true);
    history.replaceState(null, '', link.hash);
  });
}
for (const detail of details) {
  detail.addEventListener('toggle', () => {
    // Native summary interaction and map selection should display the same state.
    queueMicrotask(() => markCurrent(details.find((item) => item.open)));
  });
}
function openFromFragment() {
  const requested = document.getElementById(location.hash.slice(1));
  if (requested instanceof HTMLDetailsElement && details.includes(requested)) {
    openComponent(requested);
  } else {
    markCurrent(details.find((detail) => detail.open));
  }
}
window.addEventListener('hashchange', openFromFragment);
openFromFragment();
