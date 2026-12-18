import { useRef, useState } from 'react';
import { ActionIcon, Button, CopyButton, Modal, SegmentedControl, Tooltip } from '@mantine/core';
import {
  IconArrowUpRight,
  IconBook,
  IconBox,
  IconBug,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCode,
  IconCopy,
  IconFileCheck,
  IconFlask,
  IconHandStop,
  IconMessageCirclePlus,
  IconPencil,
  IconPlus,
  IconRoute,
} from '@tabler/icons-react';
import { useStore } from '../../store';
import { useCreateSession } from '../../lib/useCreateSession';
import { useStepResolver } from '../../lib/useStepResolver';
import { ProviderMark } from '../ProviderMark';
import type { WorkflowEditorView } from './WorkflowEditor';
import styles from './WorkflowAgentGuide.module.css';

const libraries = {
  workflows: {
    icon: IconRoute,
    label: 'Workflows',
    description: 'Run steps with approvals.',
    name: 'Bug fix',
    create:
      'Create a Lines workflow called “Bug fix”. Reproduce the bug I describe, wait for my approval, then fix it and run the tests.',
    edit: 'Edit my “Bug fix” workflow. Save the test results as “tests” and pass them to a new step that reviews the fix.',
    help: (
      <>
        Start a workflow in New session. Your first message becomes <code>{'{task}'}</code>. Choose models and
        permissions per step. Pass named results like <code>{'{outputs.tests}'}</code>
        to later steps and use <code>{'{feedback}'}</code> for retry notes. Configure packages such as Video Studio in
        the editor for extra inputs and tools.
      </>
    ),
  },
  steps: {
    icon: IconBox,
    label: 'Steps',
    description: 'Reuse prompts across workflows.',
    name: 'Review changes',
    create:
      'Create a reusable Lines step called “Review changes”. Review the diff against {task}, rank issues by severity and save the result as “findings”.',
    edit: 'Update my “Review changes” step to suggest a regression test for each finding. Keep the output name “findings”.',
    help: (
      <>
        A reusable step includes a prompt, model and permissions. Add it from your library to any workflow. Editing
        creates a version. Existing workflows keep their pinned version until you update them.
      </>
    ),
  },
  recipes: {
    icon: IconBook,
    label: 'Recipes',
    description: 'Save tasks to rerun or share.',
    name: 'Release notes',
    create:
      'Draft a Lines recipe called “Release notes” that turns commits into user-facing release notes. Give me a title, description, tags and reusable prompt to save in Recipes.',
    edit: 'Help me revise a Lines recipe. Ask me to paste its current prompt, then rewrite it to group release notes by feature and flag breaking changes. Return the revised prompt for me to save.',
    help: (
      <>
        Run a recipe on its own or use it as the first message in a workflow. Combine recipes in a bundle, add tags and
        screenshots, or share a version. To revise one in chat, paste its prompt for the agent.
      </>
    ),
  },
};

const views = Object.keys(libraries) as WorkflowEditorView[];
type OpenEditor = (view: WorkflowEditorView, key?: string) => void;

function useLibraryPreview() {
  const { resolveStepContent } = useStepResolver();
  const workflows = useStore((s) => s.workflows);
  const steps = useStore((s) => s.steps);
  const recipes = useStore((s) => s.recipes);
  const sharedWorkflows = useStore((s) => s.sharedWorkflows);
  const sharedSteps = useStore((s) => s.sharedSteps);
  const sharedRecipes = useStore((s) => s.sharedRecipes);

  function preview<T extends { id: string; ownerId?: string }>(
    own: T[],
    shared: T[],
    describe: (item: T) => { name: string; detail: string; summary: string; tools?: boolean },
    workflow = false,
  ) {
    const ids = new Set(own.map((item) => item.id));
    const foreign = shared.filter((item) => !ids.has(item.id));
    const items = [...own.slice(0, 3), ...foreign.slice(0, 3)].slice(0, 3).map((item) => {
      const owned = ids.has(item.id);
      const key = owned ? 'own:' + item.id : 'shared:' + item.ownerId + '/' + item.id;
      return { ...describe(item), key: workflow ? item.id : key, owned };
    });
    return { items, count: own.length + foreign.length };
  }

  return {
    workflows: preview(
      workflows,
      sharedWorkflows,
      (w) => {
        const contents = w.steps.map((step) => resolveStepContent(step));
        return {
          name: w.name,
          detail: w.steps.length === 1 ? '1 step' : `${w.steps.length} steps`,
          summary: contents.map((step, i) => `${i + 1}. ${step?.name ?? 'Pinned step'}`).join('   ·   '),
          tools: !!w.packages?.length || contents.some((step) => step?.packageTool || step?.packages?.length),
        };
      },
      true,
    ),
    steps: preview(steps, sharedSteps, (s) => ({
      name: s.name,
      detail: 'v' + s.version,
      summary: s.promptTemplate,
      tools: !!s.packageTool || !!s.packages?.length,
    })),
    recipes: preview(recipes, sharedRecipes, (r) => ({
      name: r.title,
      detail: r.members?.length ? `${r.members.length} recipes` : 'v' + r.version,
      summary: r.description || r.prompt || 'Recipe bundle',
    })),
  };
}

function revisionPrompt(view: WorkflowEditorView, item: { name: string; owned: boolean; tools?: boolean }) {
  const name = JSON.stringify(item.name);
  if (view === 'recipes') {
    return `Help me revise the Lines recipe ${name}. Ask me to paste the current prompt and describe the changes. Return a draft I can save in Recipes.`;
  }
  const kind = view === 'steps' ? 'step' : 'workflow';
  if (!item.owned)
    return `Help me draft my own version of the shared Lines ${kind} ${name}. Ask what I want to change.`;
  if (item.tools)
    return `Review my Lines ${kind} ${name}. Suggest changes I can apply in the editor without losing package settings. Do not save changes.`;
  return `Review my Lines ${kind} ${name}. Ask what I want to change, then show me the proposed edits before saving.`;
}

const stages = [
  { label: 'Reproduce', icon: IconBug },
  { label: 'Approval', icon: IconHandStop, variant: 'approval' },
  { label: 'Fix', icon: IconCode },
  { label: 'Test', icon: IconFlask },
  { label: 'Review', icon: IconFileCheck, variant: 'addition' },
];

function ExamplePreview({ view, editing }: { view: WorkflowEditorView; editing: boolean }) {
  if (view === 'steps') {
    return (
      <div className={styles.document}>
        <p>
          Review the diff against <code>{'{task}'}</code>. Rank issues by severity.
          {editing && <ins> Suggest a regression test for each finding.</ins>}
        </p>
        <span>
          Output <code>{'{outputs.findings}'}</code>
        </span>
      </div>
    );
  }
  if (view === 'recipes') {
    return (
      <div className={styles.document}>
        <p>
          Summarize changes since the last release in plain language.
          {editing && <ins> Group by feature and flag breaking changes.</ins>}
        </p>
        <span>#release &nbsp; #documentation</span>
      </div>
    );
  }
  return (
    <ol className={styles.flow} data-editing={editing || undefined} aria-label="Example sequence">
      {stages.map(({ label, icon: Icon, variant }, index) => (
        <li
          key={label}
          className={styles.stage}
          data-variant={variant}
          aria-hidden={variant === 'addition' && !editing}
        >
          {index > 0 && <IconChevronRight className={styles.direction} size={12} aria-hidden />}
          <span className={styles.tile} aria-hidden>
            <Icon size={21} stroke={1.65} />
          </span>
          <span className={styles.caption}>{label}</span>
        </li>
      ))}
    </ol>
  );
}

interface GuideProps {
  opened: boolean;
  onClose: () => void;
  initialView: WorkflowEditorView;
  fullScreen?: boolean;
  /** Absent in help over a manual editor. Leave its unsaved draft mounted. */
  onManual?: OpenEditor;
}

function LibraryGuide({ initialView, fullScreen, onClose, onManual }: Omit<GuideProps, 'opened'>) {
  const [view, setView] = useState(initialView);
  const [editing, setEditing] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string>();
  const previewRef = useRef<HTMLElement>(null);
  const preview = useLibraryPreview();
  const project = useStore((s) => s.activeProject);
  const pending = useStore((s) => s.pendingCreate || s.worktreePending);
  const createSession = useCreateSession();
  const library = libraries[view];
  const { items, count } = preview[view];
  const selected = items.find((item) => item.key === selectedKey);
  const prompt = selected ? revisionPrompt(view, selected) : editing ? library.edit : library.create;
  const manual = !fullScreen && onManual;
  const hasChat = !!onManual && !!project;
  const openChat = () => {
    const name = `${library.label} · ${selected ? 'Review' : library.name}`;
    if (createSession(undefined, { chatDraft: { name, text: prompt } })) onClose();
  };

  return (
    <>
      <div className={styles.picker} role="group" aria-label="Choose a library">
        {views.map((id) => {
          const { label, icon: Icon, description } = libraries[id];
          return (
            <button
              type="button"
              key={id}
              aria-pressed={id === view}
              onClick={() => {
                if (id !== view) {
                  setEditing(false);
                  setSelectedKey(undefined);
                }
                setView(id);
              }}
            >
              <span>
                <Icon size={17} aria-hidden />
                {label}
                <small>{preview[id].count}</small>
              </span>
              <span>{description}</span>
            </button>
          );
        })}
      </div>
      <section ref={previewRef} className={styles.example} aria-label={selected?.name ?? library.name + ' example'}>
        <div className={styles.canvas}>
          <div className={styles.toolbar}>
            <div className={styles.name}>
              <library.icon size={17} aria-hidden />
              <strong>{selected?.name ?? library.name}</strong>
              {!selected && <span>Example</span>}
            </div>
            {selected ? (
              <Button variant="default" size="compact-xs" onClick={() => setSelectedKey(undefined)}>
                Show example
              </Button>
            ) : (
              <SegmentedControl
                aria-label="Example prompt"
                size="xs"
                radius="md"
                value={editing ? 'edit' : 'create'}
                onChange={(value) => setEditing(value === 'edit')}
                data={[
                  {
                    value: 'create',
                    label: (
                      <span className={styles.tab}>
                        <IconPlus size={14} />
                        Create
                      </span>
                    ),
                  },
                  {
                    value: 'edit',
                    label: (
                      <span className={styles.tab}>
                        <IconPencil size={14} />
                        Edit
                      </span>
                    ),
                  },
                ]}
              />
            )}
          </div>
          {selected ? (
            <div className={styles.document}>
              <p>{selected.summary}</p>
              <span>
                {selected.owned ? 'Yours' : 'Shared'} · {selected.detail}
              </span>
            </div>
          ) : (
            <ExamplePreview view={view} editing={editing} />
          )}
        </div>
        <div className={styles.prompt}>
          <p aria-live="polite" aria-atomic="true">
            {prompt}
          </p>
          <div className={styles.actions}>
            <CopyButton key={prompt} value={prompt} timeout={1800}>
              {({ copied, copy }) => (
                <Tooltip label={copied ? 'Copied' : 'Copy prompt'} withArrow>
                  <ActionIcon
                    size={34}
                    variant="default"
                    onClick={copy}
                    aria-label={copied ? 'Copied' : `Copy prompt to ${editing || selected ? 'edit' : 'create'}`}
                  >
                    {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                  </ActionIcon>
                </Tooltip>
              )}
            </CopyButton>
            {hasChat && (
              <Button disabled={pending} onClick={openChat} rightSection={<IconArrowUpRight size={15} />} h={34}>
                Open in chat
              </Button>
            )}
          </div>
        </div>
      </section>
      <p className={styles.captionLine}>
        {hasChat
          ? 'Opens a new chat. Edit the prompt before sending.'
          : 'Copy the prompt, then choose Chat in a new session.'}
        {view === 'recipes' && ' Save the result in the Recipes editor.'}
      </p>
      {view === 'recipes' ? (
        <div className={styles.recipeAgents}>
          <ProviderMark provider="anthropic" size={18} />
          <ProviderMark provider="openai" size={17} />
          <p>Claude and Codex can draft a recipe or revise a prompt you paste.</p>
        </div>
      ) : (
        <div className={styles.agents}>
          <div>
            <h3>
              <ProviderMark provider="anthropic" size={18} />
              Claude
            </h3>
            <p>Creates and edits {view} with your approval.</p>
          </div>
          <div>
            <h3>
              <ProviderMark provider="openai" size={17} />
              Codex
            </h3>
            <p>Reads {view} and suggests edits you can apply.</p>
          </div>
        </div>
      )}
      <details className={styles.scope} key={view}>
        <summary>
          What {view} can do <IconChevronDown size={15} />
        </summary>
        <p>{library.help}</p>
      </details>
      <section className={styles.library} aria-label={`Saved ${view}`}>
        <div className={styles.libraryHeader}>
          <h3>{library.label} in your library</h3>
          {manual && (
            <Button
              size="compact-sm"
              fz={11.5}
              variant="subtle"
              onClick={() => manual(view, selected?.key)}
              rightSection={<IconChevronRight size={14} />}
            >
              Open editor
            </Button>
          )}
        </div>
        {count > 0 ? (
          <div className={styles.entries}>
            {items.map((item) => (
              <button
                key={item.key}
                type="button"
                aria-pressed={selected?.key === item.key}
                onClick={() => {
                  setSelectedKey(item.key);
                  requestAnimationFrame(() => previewRef.current?.scrollIntoView({ block: 'nearest' }));
                }}
                title={item.name}
              >
                <span>{item.name}</span>
                <small>{item.owned ? item.detail : 'Shared · ' + item.detail}</small>
              </button>
            ))}
          </div>
        ) : (
          <p>No saved {view} yet. Start with the example above.</p>
        )}
        {fullScreen && <p>The full editor is available on desktop.</p>}
      </section>
    </>
  );
}

export function WorkflowAgentGuide({ opened, ...props }: GuideProps) {
  return (
    <Modal
      opened={opened}
      onClose={props.onClose}
      title="Build with an agent"
      size={760}
      centered
      fullScreen={props.fullScreen}
      padding={props.fullScreen ? 16 : 0}
      xOffset={12}
      yOffset={16}
      radius={16}
      overlayProps={{ blur: 5, backgroundOpacity: 0.46 }}
      closeButtonProps={{ 'aria-label': 'Close workflow guide' }}
      classNames={{
        content: styles.dialog,
        header: styles.header,
        title: styles.title,
        body: styles.body,
        close: styles.close,
      }}
    >
      <LibraryGuide key={props.initialView} {...props} />
    </Modal>
  );
}

export function WorkflowAgentGuideLink({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className={styles.link} aria-haspopup="dialog" onClick={onClick}>
      <IconMessageCirclePlus size={16} aria-hidden />
      Build or edit workflows with an agent
      <IconChevronRight size={14} aria-hidden />
    </button>
  );
}
