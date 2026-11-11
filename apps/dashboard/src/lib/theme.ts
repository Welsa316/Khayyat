import { ref } from "vue";

export type ThemeChoice = "light" | "dark" | "system";

function read(): ThemeChoice {
  try {
    const v = localStorage.getItem("ra-theme");
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export const theme = ref<ThemeChoice>(read());

function apply() {
  const dark = theme.value === "dark" || (theme.value === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

export function setTheme(choice: ThemeChoice) {
  theme.value = choice;
  try {
    if (choice === "system") localStorage.removeItem("ra-theme");
    else localStorage.setItem("ra-theme", choice);
  } catch {
    /* storage unavailable: theme still applies for this session */
  }
  apply();
}

window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (theme.value === "system") apply();
});
