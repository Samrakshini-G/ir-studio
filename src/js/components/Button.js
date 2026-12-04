import { el } from '../utils/dom.js';

/** variant: 'primary' | 'secondary' | 'ghost' */
export function createButton({ label, variant = 'secondary', onClick, id, title }) {
  return el('button', {
    class: `btn${variant === 'secondary' ? '' : ` btn--${variant}`}`,
    type: 'button', id, title, onClick,
  }, label);
}
