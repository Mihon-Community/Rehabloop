import { DemoProvider } from './app/DemoProvider';
import { RouteRemountProvider, useRouteRemount } from './app/RouteRemountContext';
import { ThemeProvider } from './app/ThemeProvider';
import { useTheme } from './app/themeStore';
import { AppRoutes } from './app/routes';
import { Toaster } from './components/ui/sonner';

/** The single Toaster mount; follows the active theme (Midnight is the dark one). */
function ThemedToaster() {
  const { themeId } = useTheme();
  return <Toaster theme={themeId === 'midnight' ? 'dark' : 'light'} position="bottom-right" />;
}

function AppRoutesWithKey() {
  const { key } = useRouteRemount();
  return <AppRoutes key={key} />;
}

export default function App() {
  return (
    <ThemeProvider>
      <DemoProvider>
        <RouteRemountProvider>
          <AppRoutesWithKey />
        </RouteRemountProvider>
        <ThemedToaster />
      </DemoProvider>
    </ThemeProvider>
  );
}
