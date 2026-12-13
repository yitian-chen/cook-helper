const paths = {
  camera:
    'M4 7h3l1.7-3h6.6L17 7h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm12 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  kitchen: 'M4 11h16l-1.4 8a2 2 0 0 1-2 1.5H7.4a2 2 0 0 1-2-1.5ZM2 13h2m16 0h2M3 8h18M9 7V6a3 3 0 1 1 6 0v1',
  settings:
    'M4 6h5m4 0h7M4 12h9m4 0h3M4 18h3m4 0h9M13 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm4 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm-6 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  check: 'm5 12 4 4L19 6',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  send: 'M12 20V4m-7 7 7-7 7 7',
  play: 'M8 5v14l12-7Z',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  close: 'm6 6 12 12M6 18 18 6',
  history: 'M3 5v5h5M3 10a9 9 0 1 1 .5 6M12 7v5l3 2',
  mic: 'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 11a7 7 0 0 0 14 0m-7 7v3m-3 0h6',
  stop: 'M6 6h12v12H6Z',
  swap: 'M20 7a9 9 0 0 0-16 2m16-6v5h-5M4 17a9 9 0 0 0 16-2M4 21v-5h5',
  users: 'M11 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM1.5 20a6 6 0 0 1 12 0M15 5a3.5 3.5 0 0 1 0 7m2 2a6 6 0 0 1 5 6',
  keyboard:
    'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M9 15.5h6',
  gear: 'M9.5 3 10 1.9h4L15 5l2 .9 3-.6 2 3.5-2 2.2v2l2 2.2-2 3.5-3-.6-2 .9-1 3h-4l-1-3-2-.9-3 .6-2-3.5L4 13v-2L2 8.8l2-3.5 3 .6L9 5ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z',
  power: 'M12 2v10M7 5a9 9 0 1 0 10 0',
  chevron: 'm9 5 7 7-7 7',
};
export default function WorkspaceIcon({name}: {name: keyof typeof paths}) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
