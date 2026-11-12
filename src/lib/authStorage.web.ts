// Browsers already have localStorage, so web builds skip the expo-sqlite version in authStorage.ts.
export const authStorage = typeof localStorage === 'undefined' ? undefined : localStorage;
