<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { GF, parseCSVLine } from '../models';
import { SCRIPT_TAGGING } from '../config';
import { parseFont, checkBrowserAccepts, pickPreviewFont, guessSubsets, installLocalFont } from '../localfont';
import type { ParsedFont } from '../localfont';

// Add families from font files, for families that are not on Google Fonts
// yet. The dialog shows what the app read from each file and lets the user
// correct the family name before the family joins the list. The name is the
// key of every tag row in the CSV, so it must be the name the family has, or
// will have, on Google Fonts.

const props = defineProps<{
  gf: GF,
  files: File[],
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'added', families: string[]): void;
}>();

type Entry = {
  name: string; // The user can change it
  font: ParsedFont; // The file the previews use
  unused: string[]; // The other files of the family
  scripts: string[];
};

const loading = ref(true);
const entries = ref<Entry[]>([]);
const errors = ref<{ file: string; message: string }[]>([]);

const scriptOptions = computed(() => {
  const all = new Set<string>();
  for (const family of props.gf.families) {
    for (const s of family.subsets) all.add(s);
  }
  return [...all].sort();
});

// How many rows the loaded CSV has for each family name. A local family
// that was tagged and saved in an earlier session has rows already.
const csvRowCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const line of props.gf.loadedCSV.split("\n")) {
    const family = parseCSVLine(line)[0];
    if (family) counts.set(family, (counts.get(family) || 0) + 1);
  }
  return counts;
});

onMounted(async () => {
  const byFamily = new Map<string, ParsedFont[]>();
  for (const file of props.files) {
    try {
      const font = parseFont(await file.arrayBuffer(), file.name);
      await checkBrowserAccepts(font);
      // The reactive system does not need to look inside the font data
      Object.freeze(font);
      const group = byFamily.get(font.familyName);
      if (group) group.push(font);
      else byFamily.set(font.familyName, [font]);
    } catch (error) {
      errors.value.push({ file: file.name, message: error instanceof Error ? error.message : String(error) });
    }
  }
  for (const [familyName, fonts] of byFamily) {
    const font = pickPreviewFont(fonts);
    const guess = guessSubsets(font.codepoints, scriptOptions.value);
    // A family the app knows keeps the scripts it has, plus the new ones
    const known = props.gf.family(familyName)?.subsets || [];
    entries.value.push({
      name: familyName,
      font,
      unused: fonts.filter(f => f !== font).map(f => f.fileName),
      scripts: [...new Set([...known, ...guess])].sort(),
    });
  }
  loading.value = false;
});

function nameProblem(entry: Entry): string | null {
  if (entry.name === "") return "Give the family a name.";
  if (/[",]/.test(entry.name)) return "The name cannot have a comma or a quotation mark.";
  if (entries.value.some(other => other !== entry && other.name === entry.name)) {
    return "Two families cannot have the same name.";
  }
  return null;
}

const canSubmit = computed(() =>
  entries.value.length > 0 && entries.value.every(entry => nameProblem(entry) === null)
);

function axisRange(value: number): string {
  return String(Number(value.toFixed(2)));
}

function submit() {
  if (!canSubmit.value) return;
  const names: string[] = [];
  for (const entry of entries.value) {
    const axes = entry.font.axes.map(axis => ({ ...axis }));
    const family = props.gf.addLocalFamily(entry.name, axes, [...entry.scripts]);
    installLocalFont(family.name, entry.font);
    names.push(family.name);
  }
  emit('added', names);
  emit('close');
}
</script>

<template>
  <div class="dialog-overlay" @click.self="emit('close')">
    <div class="dialog">
      <h3>Add local fonts</h3>
      <p class="hint">
        Tag a family that is not on Google Fonts yet, or a new version of a family. The font file
        stays in this page: after a reload, add the file again. Save changes saves the tags as usual.
        The family name must be the name the family has, or will have, on Google Fonts.
      </p>

      <p v-if="loading">Reading the files...</p>

      <ul v-if="errors.length" class="file-errors">
        <li v-for="error in errors" :key="error.file"><b>{{ error.file }}</b>: {{ error.message }}</li>
      </ul>
      <p v-if="!loading && entries.length === 0 && errors.length === 0">
        There are no TTF or OTF files to add.
      </p>

      <div v-for="(entry, idx) in entries" :key="entry.font.fileName + idx" class="entry">
        <button class="leave-out" title="Do not add this family" @click="entries.splice(idx, 1)">✕</button>
        <label>Family name
          <input type="text" v-model.trim="entry.name" class="family-name" />
        </label>
        <div v-if="nameProblem(entry)" class="problem">{{ nameProblem(entry) }}</div>
        <div v-else-if="gf.family(entry.name)" class="note">
          The app has a family with this name. The file replaces its preview, axes and scripts
          for this session. Its tags stay.
        </div>
        <div v-else class="note">
          A new family.
          <span v-if="csvRowCounts.get(entry.name)">
            The tags file has {{ csvRowCounts.get(entry.name) }} rows for this name, and the app loads them.
          </span>
        </div>
        <div class="detail">File: {{ entry.font.fileName }}
          <span v-if="entry.unused.length" class="unused" :title="entry.unused.join('\n')">
            ({{ entry.unused.length }} more {{ entry.unused.length === 1 ? 'file' : 'files' }} of this family not used)
          </span>
        </div>
        <div class="detail">Axes:
          <span v-if="entry.font.axes.length === 0">none, a static font</span>
          <span v-for="axis in entry.font.axes" :key="axis.tag" class="axis">
            {{ axis.tag }} {{ axisRange(axis.min) }} to {{ axisRange(axis.max) }}
          </span>
        </div>
        <div v-if="SCRIPT_TAGGING" class="detail">Scripts, a guess from the characters in the font:
          <v-select multiple v-model="entry.scripts" :options="scriptOptions" placeholder="No scripts"></v-select>
        </div>
      </div>

      <hr />
      <button @click="submit" :disabled="!canSubmit">Add</button>
      <button @click="emit('close')">Cancel</button>
    </div>
  </div>
</template>

<style scoped>
.dialog-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.3);
  z-index: 100;
  display: flex;
  align-items: flex-start;
  justify-content: center;
}

.dialog {
  background: white;
  padding: 20px;
  border-radius: 8px;
  max-width: 600px;
  width: 100%;
  margin-top: 50px;
  max-height: 80vh;
  overflow: auto;
}

.hint {
  margin: 4px 0 8px;
  font-size: 0.85em;
  color: #555;
}

.entry {
  margin-top: 12px;
  padding: 8px 12px;
  background: #f3f4f6;
  border-radius: 6px;
}

.family-name {
  width: 320px;
  margin-left: 8px;
  font-size: 1em;
}

.note,
.detail {
  margin-top: 4px;
  font-size: 0.9em;
  color: #555;
}

.leave-out {
  float: right;
}

.problem {
  margin-top: 4px;
  color: #c02007;
}

.axis {
  margin-right: 12px;
  font-family: monospace;
}

.unused {
  color: #888;
}

.file-errors {
  color: #c02007;
  padding-left: 20px;
}
</style>
