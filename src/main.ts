import Vue from "vue";
import App from "./App.vue";
import "./assets/main.css";
import "vue-select/dist/vue-select.css";

import AddTags from "./components/AddTags.vue";
import AddStaticTag from "./components/AddStaticTag.vue";
import AddVariableTag from "./components/AddVariableTag.vue";
import CompactTagView from "./components/CompactTagView.vue";
import Panel from "./components/Panel.vue";
import SampleText from "./components/SampleText.vue";
import TagView from "./components/TagView.vue";
import TagsByCategories from "./components/TagsByCategories.vue";
import TagsByFont from "./components/TagsByFont.vue";
import Todo from "./components/Todo.vue";
import UntaggedFamilies from "./components/UntaggedFamilies.vue";
import UntaggedAxes from "./components/UntaggedAxes.vue";
import PlaceholderTagAdder from "./components/PlaceholderTagAdder.vue";
import LazyCard from "./components/LazyCard.vue";
import ScriptStarter from "./components/ScriptStarter.vue";
import LocalFontAdder from "./components/LocalFontAdder.vue";
import vSelect from "vue-select";

Vue.component("v-select", vSelect);
Vue.component("panel", Panel);
Vue.component("add-tags", AddTags);
Vue.component("add-static-tag", AddStaticTag);
Vue.component("add-variable-tag", AddVariableTag);
Vue.component("tags-by-categories", TagsByCategories);
Vue.component("tags-by-font", TagsByFont);
Vue.component("tag-view", TagView);
Vue.component("compact-tag-view", CompactTagView);
Vue.component("todo", Todo);
Vue.component("untagged-families", UntaggedFamilies);
Vue.component("untagged-axes", UntaggedAxes);
Vue.component("sample-text", SampleText);
Vue.component("placeholder-tag-adder", PlaceholderTagAdder);
Vue.component("script-starter", ScriptStarter);
Vue.component("local-font-adder", LocalFontAdder);
Vue.component("lazy-card", LazyCard);

var app = new Vue({
  el: "#app",
  render: (h) => h(App),
});
