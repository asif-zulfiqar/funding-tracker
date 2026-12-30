// The icons of the design: 16 x 16 lines in the colour of the text.

const PATHS = {
  overview: "M2.5 8.5 8 3l5.5 5.5M4 7.5V13h8V7.5",
  enrichment: "M2 4h12v8.5H2zM2 4.5l6 4.5 6-4.5",
  fit: "M2.5 8.5 6 12l7.5-8",
  all: "M2 4h12M2 8h12M2 12h12",
  firms: "M2.5 13.5h11M3.5 13V6.5M8 13V6.5M12.5 13V6.5M2 6.5 8 2.5l6 4z",
  angels: "M8 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5M3 13.5c.5-2.5 2.5-4 5-4s4.5 1.5 5 4",
  companies: "M3 13.5v-11h6v11M9 6.5h4v7M5 5.5h2M5 8.5h2M2 13.5h12",
  grants: "M8 2.5v11M11 4.8C10.3 4 9.3 3.7 8 3.7c-1.8 0-3 .8-3 2.1C5 9 11.2 7 11.2 10.2c0 1.3-1.3 2.1-3.2 2.1-1.4 0-2.5-.4-3.2-1.2",
  accelerators: "M9 2 3.5 9H8l-1 5 5.5-7H8z",
  loans: "M2 4.5h12v7H2zM8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3",
  perks: "M2.5 7h11v6.5h-11zM2 4.5h12V7H2zM8 4.5v9M8 4.5C6 4.5 5 3.8 5 3s1.8-1 3 1.5C9.2 2 11 2.2 11 3s-1 1.5-3 1.5",
  logout: "M6 14H3V2h3M10.5 11.5 14 8l-3.5-3.5M14 8H6",
  menu: "M2 4h12M2 8h12M2 12h12",
  download: "M8 2v8M4.5 7 8 10.5 11.5 7M2.5 13.5h11",
  down: "m4 6 4 4 4-4",
  up: "m4 10 4-4 4 4",
  next: "m6 3.5 4.5 4.5L6 12.5",
};

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return <svg className="icon" viewBox="0 0 16 16" aria-hidden><path d={PATHS[name]} /></svg>;
}

export function Brand() {
  return <div className="brand"><i aria-hidden><b style={{ height: 6 }} /><b style={{ height: 10 }} /><b style={{ height: 14 }} /></i>Funding Tracker</div>;
}
