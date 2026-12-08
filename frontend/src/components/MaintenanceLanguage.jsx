import React, { createContext, useContext, useState } from 'react';
import { Globe2 } from 'lucide-react';
import { maintenanceLanguages, maintenanceText, maintenanceMoney } from '../utils/maintenanceLocale.js';

const languageKey = 'geohex-maintenance-language';
const MaintenanceLanguage = createContext(null);

export function MaintenanceLanguageProvider({ children }) {
  const [language, setLanguage] = useState(() => {
    const stored = localStorage.getItem(languageKey);
    return Object.hasOwn(maintenanceLanguages, stored) ? stored : 'en';
  });
  const selectLanguage = (next) => {
    setLanguage(next);
    localStorage.setItem(languageKey, next);
  };
  const value = {
    language,
    selectLanguage,
    t: (source, values) => maintenanceText(language, source, values),
    money: (paise) => maintenanceMoney(language, paise),
  };
  return <MaintenanceLanguage.Provider value={value}>{children}</MaintenanceLanguage.Provider>;
}

export function useMaintenanceLanguage() {
  return useContext(MaintenanceLanguage);
}

export function LanguagePicker() {
  const { t, language, selectLanguage } = useMaintenanceLanguage();
  return <label className="maint-language">
    <Globe2 size={17} aria-hidden="true" />
    <select aria-label={t('Language')} value={language} onChange={(event) => selectLanguage(event.target.value)}>
      {Object.entries(maintenanceLanguages).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
    </select>
  </label>;
}
