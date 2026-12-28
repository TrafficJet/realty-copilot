import { Platform } from 'react-native';
// In a browser (used only to test the screens) the app talks to the page's own address; on a phone, to the live site.
export const BASE = Platform.OS === 'web' ? '' : 'https://realtycopilot.app';
export const APP_VERSION = '1.0.0';      // keep the same as "version" in app.json
export const LONG_EDGE = 1536;           // photos are sent no larger than this on the long side
export const MAX_TALK = 60;              // seconds of one voice note
export const PTYPES = ['Single-family home', 'Condo', 'Townhouse', 'Apartment', 'Multi-family', 'Land'];
export const KIND_LABEL = { exterior: 'Outside', living: 'Living room', kitchen: 'Kitchen', dining: 'Dining', bedroom: 'Bedroom', bathroom: 'Bathroom', office: 'Office', hallway: 'Hallway', laundry: 'Laundry', garage: 'Garage', outdoor: 'Yard', view: 'View' };
