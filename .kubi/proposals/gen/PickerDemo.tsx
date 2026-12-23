import { useMemo, useState } from 'react';
import styles from '../../../web/src/components/Composer.module.css';
import { GenCard, SAMPLE_REFS, configFor, useGen, widthStyle } from './GenComposer';
import { PickerPanel } from './ModelPicker';

/**
 * Gen AI proposal (design only): the model picker, held open above the composer
 * it belongs to, to try out in one place. Choosing a model rebuilds the
 * composer below. The composer's own model button opens the same picker.
 */
export function PickerDemo({ model = 'nano-banana-2', width }: { model?: string; width?: number }) {
  const gen = useGen(useMemo(() => configFor(model, { refs: [SAMPLE_REFS[0]] }), [model]));
  const [picks, setPicks] = useState(0);
  return (
    <div className={styles.palette} style={{ ...widthStyle(width), display: 'flex', flexDirection: 'column' }}>
      <div className={styles.menu} style={{ alignSelf: 'flex-start', margin: '0 0 14px 44px', padding: 0 }}>
        {/* Reopened on each pick, as the real one is: recent models move up. */}
        <PickerPanel
          key={picks}
          value={gen.model.id}
          memory={gen.memory}
          onChoose={(id) => {
            gen.chooseModel(id);
            setPicks((n) => n + 1);
          }}
        />
      </div>
      <GenCard gen={gen} />
    </div>
  );
}
