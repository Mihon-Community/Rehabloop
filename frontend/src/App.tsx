import { DemoProvider } from './app/DemoProvider';
import { ThemeProvider } from './app/ThemeProvider';
import { useTheme } from './app/themeStore';
import { AppRoutes } from './app/routes';
import { Toaster } from './components/ui/sonner';

/** The single Toaster mount; follows the active theme (Midnight is the dark one). */
function ThemedToaster() {
  const { themeId } = useTheme();
  return <Toaster theme={themeId === 'midnight' ? 'dark' : 'light'} position="bottom-right" />;
}

export default function App() {
  return (
    <ThemeProvider>
      <DemoProvider>
        <AppRoutes />
        <ThemedToaster />
      </DemoProvider>
    </ThemeProvider>
  );
}
