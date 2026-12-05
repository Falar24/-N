import { flushSync } from 'react-dom';

const event = 'analytics-print-scope';
let printAll = false;

export function subscribeAnalyticsPrint(notify: () => void) {
  window.addEventListener(event, notify);
  return () => window.removeEventListener(event, notify);
}

export const printAllAnalyticsRows = () => printAll;

export function printAnalytics(all: boolean) {
  flushSync(() => {
    printAll = all;
    window.dispatchEvent(new Event(event));
  });
  const reset = () => {
    printAll = false;
    window.dispatchEvent(new Event(event));
  };
  window.addEventListener('afterprint', reset, { once: true });
  window.print();
}
