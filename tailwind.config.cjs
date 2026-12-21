/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx}",
    "./components/**/*.{js,ts,jsx,tsx}",
    "./lib/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      colors: {
        ink: "#f2ece4",
        "ink-muted": "#9c9489",
        ground: "#0c0b0a",
        surface: "#151311",
        "surface-elevated": "#1e1b18",
        line: "#2b2722",
        ember: "#e8632c",
        "ember-soft": "#f48a5b",
      },
    },
  },
  plugins: [],
};
