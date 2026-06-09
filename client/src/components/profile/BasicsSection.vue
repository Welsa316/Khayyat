<script setup lang="ts">
import type { JsonResume } from "@khayyat/shared";
import FieldInput from "../ui/FieldInput.vue";
import FieldTextarea from "../ui/FieldTextarea.vue";
import SectionCard from "../ui/SectionCard.vue";

// The editor normalizes the draft so basics and basics.location always exist.
const props = defineProps<{
  basics: NonNullable<JsonResume["basics"]> & {
    location: NonNullable<NonNullable<JsonResume["basics"]>["location"]>;
  };
}>();

const basics = props.basics;
</script>

<template>
  <SectionCard title="Basics" subtitle="Who you are and how to reach you">
    <div class="grid grid-cols-2 gap-4">
      <FieldInput v-model="basics.name" label="Full name" placeholder="Jane Doe" />
      <FieldInput v-model="basics.label" label="Headline" placeholder="Full-Stack Engineer" />
      <FieldInput v-model="basics.email" label="Email" type="email" placeholder="jane@example.com" />
      <FieldInput v-model="basics.phone" label="Phone" placeholder="+1 555 000 0000" />
      <FieldInput v-model="basics.url" label="Website" placeholder="https://janedoe.dev" />
      <div class="grid grid-cols-3 gap-2">
        <FieldInput v-model="basics.location.city" label="City" placeholder="Berlin" />
        <FieldInput v-model="basics.location.region" label="Region" placeholder="BE" />
        <FieldInput v-model="basics.location.countryCode" label="Country" placeholder="DE" />
      </div>
    </div>
    <div class="mt-4">
      <FieldTextarea
        v-model="basics.summary"
        label="Summary"
        :rows="3"
        placeholder="Two or three sentences about what you actually do."
      />
    </div>
  </SectionCard>
</template>
