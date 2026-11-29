import React, { useEffect } from "react";
import { useHomePage } from "../contexts/HomePageContext";
import HeroSection from "../components/home/HeroSection";
import ServiceCards from "../components/home/ServiceCards";
import CallToAction from "../components/home/CallToAction";
import FindProfessionals from "../components/home/FindProfessionals";
import SponsoredContent from "../components/home/SponsoredContent";
import PartnersSection from "../components/home/PartnersSection";
import FindClinics from "../components/home/FindClinics";

function HomeContent() {
  const { 
    ptPromotions, 
    clinicPromotions, 
    sponsoredProducts, 
    fetchHomePageData,
    forceRefreshHomePage 
  } = useHomePage();

  useEffect(() => {
    fetchHomePageData();
  }, [fetchHomePageData]); // fetchHomePageData is stable due to useCallback

  return (
    <>
      {/* Debug button - remove in production */}
      {import.meta.env.DEV &&
      <div className="fixed top-4 right-4 z-50">
        <button
          onClick={forceRefreshHomePage}
          className="bg-red-500 text-white px-3 py-1 rounded text-sm hover:bg-red-600"
        >
          Clear Cache & Refresh
        </button>
      </div>
      }
      
      <HeroSection />
      <ServiceCards />
      <FindProfessionals promotions={ptPromotions} />
      <FindClinics promotions={clinicPromotions} />
      <SponsoredContent products={sponsoredProducts} />
      <PartnersSection />
      <CallToAction />
    </>
  );
}

export default function Home() {
  return <HomeContent />;
}
