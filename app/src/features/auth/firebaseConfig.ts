import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';

export const firebaseConfig = {
	apiKey: 'AIzaSyBObbDhbNLPB-Mwas-05ILPd0GeFe5zoJI',
	authDomain: 'indubindu-24717.firebaseapp.com',
	projectId: 'indubindu-24717',
	storageBucket: 'indubindu-24717.firebasestorage.app',
	messagingSenderId: '910019532940',
	appId: '1:910019532940:web:e5c2ca736db5ca048543a9',
	measurementId: 'G-KCE0CLXMN9',
};

export const firebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const firebaseAuth = getAuth(firebaseApp);
