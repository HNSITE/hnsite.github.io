import { initializeApp } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCpFcaQuZ8GzQjtJrsDSwUBJQCLXN9sDHE",
  authDomain: "hnboard.firebaseapp.com",
  projectId: "hnboard",
  storageBucket: "hnboard.firebasestorage.app",
  messagingSenderId: "84427285806",
  appId: "1:84427285806:web:e63133e01c387f776646bf"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

export { auth, db };
