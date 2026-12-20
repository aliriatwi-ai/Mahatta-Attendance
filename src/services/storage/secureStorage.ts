import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
const memory:Record<string,string>={};
export async function setItem(key:string,value:string){ if(Platform.OS==='web'){memory[key]=value;return;} await SecureStore.setItemAsync(key,value); }
export async function getItem(key:string){ if(Platform.OS==='web') return memory[key]??null; return SecureStore.getItemAsync(key); }
export async function deleteItem(key:string){ if(Platform.OS==='web'){delete memory[key];return;} await SecureStore.deleteItemAsync(key); }
