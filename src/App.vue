<script setup lang="ts">
import type { ComputedRef } from 'vue';
import { onBeforeMount, onMounted, onBeforeUnmount, ref, computed } from 'vue';
import { GF, Font } from './models';
import type { Tagging } from './models';
import type { Panel, PanelSpec } from './components/Panel.vue';
import type { FilterSet } from './components/AddTags.vue';
import { EventBus } from './eventbus';
import { SCRIPT_TAGGING, LINT_RULES } from './config';
import { sampleTextFor } from './pangrams';
import { filesFromDrop } from './localfont';

let appLoaded = ref(false);
let showUndefined = ref(false);
let showPlaceholderDialog = ref(false);
let showScriptStarter = ref(false);
let vfDisplayMode = ref<'animated' | 'list'>('animated');
let commitRef = ref('refs/heads/main');

function loadFromCommit() {
  if (gf.value) {
    gf.value.loadTaggings(commitRef.value);
  }
}
let gf = ref<GF | null>(null);
// @ts-ignore
window.gf = gf; // For debugging 
let nextPanelId = 1;
function newPanel(spec: PanelSpec): Panel {
  return { ...spec, id: nextPanelId++ };
}
let panels = ref<Panel[]>([
  newPanel({ type: 'font', font: 'Roboto' }),
  newPanel({ type: 'categories', categories: ['/Expressive/Loud', '/Expressive/Childlike'] }),
]);

let categories: ComputedRef<string[]> = computed(() => {
  return gf.value ? gf.value.uniqueTagNames() : [];
});


function addFontPanel(font: string) {
  panels.value.push(newPanel({ type: 'font', font }));
}
function addTodoPanel() {
  panels.value.push(newPanel({ type: 'todo' }));
}
function addUntaggedPanel() {
  panels.value.push(newPanel({ type: 'untagged' }));
}
function addUntaggedAxesPanel() {
  panels.value.push(newPanel({ type: 'untagged-axes' }));
}
function addCategoriesPanel(categories: string[]) {
  panels.value.push(newPanel({ type: 'categories', categories }));
}
function removePanel(idx: number) { panels.value.splice(idx, 1); }

// Local fonts: the user drops TTF or OTF files, or a folder of them, on the
// window to tag a family that is not on Google Fonts yet. The "Add local
// font" button does the same with a file dialog.
const localFiles = ref<File[] | null>(null);
// A new key for each set of files, so a second drop while the dialog is open
// gives a fresh dialog
const localFilesKey = ref(0);
const draggingFiles = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
// The stylesheet links are for the families the Google Fonts API serves. A
// local family has its own @font-face rule, see installLocalFont.
const remoteFamilies = computed(() => (gf.value?.loadedFamilies || []).filter(f => !f.local));
// One panel for each family is too many when the user drops a folder of
// families. The others are in the family list of every font panel.
const MAX_LOCAL_PANELS = 3;

function showLocalFontDialog(files: File[]) {
  if (files.length === 0 || !appLoaded.value) return;
  localFiles.value = files;
  localFilesKey.value++;
}
function localFontsAdded(families: string[]) {
  families.slice(0, MAX_LOCAL_PANELS).forEach(addFontPanel);
}
function filesPicked() {
  const input = fileInput.value;
  if (!input) return;
  showLocalFontDialog(Array.from(input.files || []));
  input.value = ''; // So the same file can be picked again
}
// A drag of text in a sample is not a drag of files, and is left alone
function isFileDrag(event: DragEvent): boolean {
  return !!event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files');
}
// The browser sends dragover again and again while files are over the
// window, at most 550 ms apart. When the events stop, the drag went out of
// the window or the user cancelled it. dragleave is not a good signal: it
// fires for every element the pointer crosses.
const DRAG_END_MS = 700;
let dragEndTimer: number | undefined;
function onDragOver(event: DragEvent) {
  if (!isFileDrag(event)) return;
  // Tell the browser the window takes the drop
  event.preventDefault();
  event.dataTransfer!.dropEffect = 'copy';
  draggingFiles.value = true;
  window.clearTimeout(dragEndTimer);
  dragEndTimer = window.setTimeout(() => { draggingFiles.value = false; }, DRAG_END_MS);
}
async function onDrop(event: DragEvent) {
  if (!isFileDrag(event)) return;
  // Without this the browser opens the file and the session's edits are lost
  event.preventDefault();
  window.clearTimeout(dragEndTimer);
  draggingFiles.value = false;
  showLocalFontDialog(await filesFromDrop(event.dataTransfer!));
}
onMounted(() => {
  window.addEventListener('dragover', onDragOver);
  window.addEventListener('drop', onDrop);
});
onBeforeUnmount(() => {
  window.removeEventListener('dragover', onDragOver);
  window.removeEventListener('drop', onDrop);
  window.clearTimeout(dragEndTimer);
});
// After Start script tagging: three views of the category. New panel ids give
// fresh views even where a category panel was already open.
function startScriptTagging({ script, category }: { script: string; category: string }) {
  // The two script panels show Latin and the script side by side. The third
  // panel lists every family, most without the script, so it keeps the default.
  const sampleText = sampleTextFor([script]);
  panels.value = [
    newPanel({ type: 'categories', categories: [category], sortBy: 'score', scriptFilter: [script], placeholdersOnly: true, sampleText }),
    newPanel({ type: 'categories', categories: [category], sortBy: 'family', scriptFilter: [script], sampleText }),
    newPanel({ type: 'categories', categories: [category], sortBy: 'score' }),
  ];
}
function shiftLeft(idx: number) {
  if (idx > 0) {
    const panel = panels.value.splice(idx, 1)[0];
    panels.value.splice(idx - 1, 0, panel);
  }
}
function shiftRight(idx: number) {
  if (idx < panels.value.length - 1) {
    const panel = panels.value.splice(idx, 1)[0];
    panels.value.splice(idx + 1, 0, panel);
  }
}
function removeTag(tag: Tagging) {
  // const index = tags.value!.items.indexOf(tag);
  // if (index !== -1) {
  //   tags.value!.items.splice(index, 1);
  // }
}
function updateTags(newTags: any) {
  // tags.value = newTags;
}

onBeforeMount(async () => {
  gf.value = new GF();
  await gf.value.getFamilyData();
  if (LINT_RULES) await gf.value.getLintRules();
  await gf.value.getTagDefinitions();
  gf.value.loadFamilies();
  gf.value.loadTaggings();

  // Subscribe to events
  EventBus.$on('ensure-loaded', (family: string) => {
    gf.value?.ensureLoaded(family);
  });

  EventBus.$on('add-font-panel', addFontPanel);
  EventBus.$on('remove-tag', removeTag);
  EventBus.$on('update:tags', updateTags);

  appLoaded.value = true;

});


</script>


<template>
  <div id="app">
    <div id="fonts">
      <link v-for="family in remoteFamilies" :key="family.name" :href="family.url" rel="stylesheet">
    </div>
    <div id="content" v-if="appLoaded">
      <button @click="addFontPanel('Maven Pro')">Tags in font</button>
      <button @click="fileInput?.click()"
        title="Tag a family that is not on Google Fonts yet. You can also drop TTF or OTF files on the window.">Add local font</button>
      <input ref="fileInput" type="file" multiple accept=".ttf,.otf" style="display: none" @change="filesPicked" />
      <button @click="addCategoriesPanel(['/Expressive/Loud'])">Tags in category</button>
      <button @click="addTodoPanel()">Todo List</button>
      <button @click="addUntaggedPanel()">Untagged families</button>
      <button @click="addUntaggedAxesPanel()">Untagged axes</button>
      <button @click="gf?.exportTaggings()">Save changes</button>
      <button @click="showPlaceholderDialog = true">Placeholder Tags</button>
      <button v-if="SCRIPT_TAGGING" @click="showScriptStarter = true">Start script tagging</button>
      <input type="checkbox" v-model="showUndefined">Show all</input>
      <button @click="vfDisplayMode = vfDisplayMode === 'animated' ? 'list' : 'animated'">
        VF: {{ vfDisplayMode === 'animated' ? 'Animated' : 'List' }}
      </button>
      <label>Commit: <input type="text" v-model.lazy="commitRef" @change="loadFromCommit"
        style="width: 280px; font-family: monospace;" /></label>
      <span v-if="SCRIPT_TAGGING" class="script-mode">Script tagging: saves to families-scripts.csv</span>
      <placeholder-tag-adder v-if="showPlaceholderDialog" :gf="gf" @close="showPlaceholderDialog = false" />
      <script-starter v-if="showScriptStarter" :gf="gf" @start="startScriptTagging" @close="showScriptStarter = false" />
      <local-font-adder v-if="localFiles" :key="localFilesKey" :gf="gf" :files="localFiles" @added="localFontsAdded"
        @close="localFiles = null" />
      <div v-if="draggingFiles" class="drop-overlay">Drop TTF or OTF files to tag the family</div>
      <div style="display: flex; flex-direction: row; width: 100vw; min-height: 100vh;">
        <div v-for="(panel, idx) in panels" :key="panel.id"
          :style="{ flex: '1 1 0', minWidth: 0, borderRight: idx < panels.length - 1 ? '1px solid #eee' : 'none', height: '100vh', overflow: 'auto' }">
          <panel :panel="panel" :gf="gf" :idx="idx" @remove-panel="removePanel(idx)" @shift-left="shiftLeft(idx)"
            @shift-right="shiftRight(idx)" :showUndefined="showUndefined" :vfDisplayMode="vfDisplayMode">
          </panel>
        </div>
      </div>
    </div>
    <div v-else>Loading...</div>
  </div>
</template>
