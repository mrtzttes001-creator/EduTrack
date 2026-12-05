import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

const firebaseConfig = {
  apiKey: 'AIzaSyA9Y40VJnA28o_2fJPIdDppYYyz6bsx7kY',
  authDomain: 'edutrack-13bae.firebaseapp.com',
  projectId: 'edutrack-13bae',
  storageBucket: 'edutrack-13bae.firebasestorage.app',
  messagingSenderId: '690948655803',
  appId: '1:690948655803:web:d57e2bd2fbb02662d1b79e',
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);

export const storage = getStorage(app);
