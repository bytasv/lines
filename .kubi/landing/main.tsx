import '../mocks/viteDefines';
import '@mantine/core/styles.css';
import '../../web/src/index.css';
import ReactDOM from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { theme } from '../../web/src/theme';
import { CARDS } from './cards';
import { SCENES } from './scenes';

/* One picture on an empty page: ?scene=<name>&scheme=dark|light. Without a name, the list of them. */
const params = new URLSearchParams(location.search);
const scene = params.get('scene');
const ALL = { ...SCENES, ...CARDS };

ReactDOM.createRoot(document.getElementById('root')!).render(
  <MantineProvider theme={theme} forceColorScheme={params.get('scheme') === 'light' ? 'light' : 'dark'}>
    <MemoryRouter>
      {scene ? (
        <div id="scene" style={{ width: 'max-content' }}>
          {ALL[scene]}
        </div>
      ) : (
        <ul id="scenes">
          {Object.keys(ALL).map((name) => (
            <li key={name}>
              <a href={`?scene=${name}`}>{name}</a>
            </li>
          ))}
        </ul>
      )}
    </MemoryRouter>
  </MantineProvider>,
);
