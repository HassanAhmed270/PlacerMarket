function text(value) {
  return value == null ? '' : String(value)
}

function managedAttributePrefill(options, value) {
  if (!value) return { choice: '', custom: '' }
  const option = options.find((item) => item.value === value)
  return option
    ? { choice: option.id, custom: '' }
    : { choice: 'custom', custom: value }
}

export function prefillEditDraft(draft, managedAttributes = {}) {
  const color = text(draft.color)
  const fabricMaterial = text(draft.fabric_material)
  const brand = text(draft.brand)
  const colorPrefill = managedAttributePrefill(managedAttributes.color || [], color)
  const fabricPrefill = managedAttributePrefill(managedAttributes.fabric || [], fabricMaterial)
  const brandPrefill = managedAttributePrefill(managedAttributes.brand || [], brand)

  return {
    id: text(draft.id),
    title: text(draft.title),
    mainCategoryId: text(draft.main_category_id),
    subCategoryId: text(draft.sub_category_id),
    sizeOptionId: text(draft.size_option_id),
    condition: text(draft.condition),
    replicaDisclosure: text(draft.replica_disclosure),
    askingPrice: text(draft.asking_price),
    description: text(draft.description),
    embellishmentDetail: text(draft.embellishment_detail),
    seoChoice: text(draft.seo_choice) || 'recommended',
    seoTitle: text(draft.seo_title),
    seoDescription: text(draft.seo_description),
    originalSubCategoryId: text(draft.sub_category_id),
    originalSizeOptionId: text(draft.size_option_id),
    colorChoice: colorPrefill.choice,
    colorCustom: colorPrefill.custom,
    fabricChoice: fabricPrefill.choice,
    fabricCustom: fabricPrefill.custom,
    brandChoice: brandPrefill.choice,
    brandCustom: brandPrefill.custom,
  }
}

function managedAttributePatch(form, choiceField, customField, idField, valueField) {
  const choice = text(form[choiceField]).trim()
  if (choice === 'custom') {
    const custom = text(form[customField]).trim()
    return custom ? { [valueField]: custom } : { [valueField]: null }
  }
  return choice ? { [idField]: choice } : { [valueField]: null }
}

export function buildEditDraftPatch(form, {
  includeSizeOption = true,
  sizeRequired = false,
  clearSizeOption = false,
} = {}) {
  const patch = {
    title: text(form.title),
    condition: text(form.condition),
    replicaDisclosure: text(form.replicaDisclosure),
    askingPrice: form.askingPrice ? Number(form.askingPrice) : null,
    description: text(form.description),
    embellishmentDetail: text(form.embellishmentDetail),
    seoChoice: text(form.seoChoice) || 'recommended',
    seoTitle: text(form.seoTitle),
    seoDescription: text(form.seoDescription),
    ...managedAttributePatch(form, 'colorChoice', 'colorCustom', 'colorId', 'color'),
    ...managedAttributePatch(form, 'fabricChoice', 'fabricCustom', 'fabricId', 'fabricMaterial'),
    ...managedAttributePatch(form, 'brandChoice', 'brandCustom', 'brandId', 'brand'),
  }
  const mainCategoryId = text(form.mainCategoryId).trim()
  const subCategoryId = text(form.subCategoryId).trim()
  if (mainCategoryId) patch.mainCategoryId = mainCategoryId
  if (subCategoryId) patch.subCategoryId = subCategoryId

  if (includeSizeOption) {
    const sizeOptionId = text(form.sizeOptionId).trim()
    if (sizeOptionId) patch.sizeOptionId = sizeOptionId
    else if (!sizeRequired) patch.sizeOptionId = null
  } else if (clearSizeOption) {
    patch.sizeOptionId = null
  }

  return patch
}
