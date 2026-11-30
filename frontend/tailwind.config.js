/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        f1: {
          bg: "#0B0D10",
          panel: "#131720",
          border: "#222938",
          red: "#E10600",
          green: "#00E676",
          amber: "#FFB300",
          cyan: "#00D2FF",
        },
      },
      fontFamily: {
        mono: ["JetBrains Mono", "Fira Code", "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
};
