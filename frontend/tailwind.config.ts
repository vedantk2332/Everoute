/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        obsidian: {
          950: '#070a12',
          900: '#0b0f19',
          850: '#101624',
          800: '#161f33',
          700: '#222f4a',
        },
      },
      boxShadow: {
        glowEmerald: '0 0 24px -6px rgba(16, 185, 129, 0.35)',
        glowCyan: '0 0 24px -6px rgba(56, 189, 248, 0.35)',
      },
    },
  },
  plugins: [],
};
